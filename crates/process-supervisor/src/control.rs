//! One private, noninteractive lifetime. The caller supplies only opaque IDs
//! on argv. No command bytes, OS diagnostics or payload data enter receipts.
use crate::cancel::Cancel;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
#[cfg(unix)]
use std::os::fd::AsFd;
#[cfg(windows)]
use std::os::windows::io::AsHandle;
use std::{
    collections::HashSet,
    ffi::OsString,
    fs::File,
    io::{self, Read, Write},
    path::PathBuf,
    process::{Command, ExitStatus, Stdio},
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};
#[derive(Deserialize, Serialize, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
struct Message<T> {
    v: u8,
    run: String,
    file: String,
    case: u32,
    lifetime: String,
    generation: u32,
    seq: u32,
    #[serde(rename = "type")]
    kind: String,
    body: T,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Native {
    #[cfg(unix)]
    bytes: String,
    #[cfg(windows)]
    wide: String,
}
impl Native {
    fn decode(self) -> Option<OsString> {
        #[cfg(unix)]
        {
            use std::os::unix::ffi::OsStringExt;
            let b = STANDARD.decode(self.bytes).ok()?;
            (!b.contains(&0)).then(|| OsString::from_vec(b))
        }
        #[cfg(windows)]
        {
            use std::os::windows::ffi::OsStringExt;
            let b = STANDARD.decode(self.wide).ok()?;
            let (units, tail) = b.as_chunks::<2>();
            if !tail.is_empty() {
                return None;
            }
            let w: Vec<_> = units.iter().copied().map(u16::from_le_bytes).collect();
            (!w.contains(&0)).then(|| OsString::from_wide(&w))
        }
    }
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Start {
    program: Native,
    args: Vec<Native>,
    cwd: Native,
    env: Vec<(Native, Native)>,
    budget_ms: u64,
    require: String,
    shutdown: String,
    stdio: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Dispose {}
impl Start {
    fn launch(self) -> Option<(Command, Duration)> {
        if self.require != "root"
            || self.shutdown != "discard"
            || self.stdio != "null"
            || !(1..=2000).contains(&self.budget_ms)
        {
            return None;
        }
        let program = PathBuf::from(self.program.decode()?);
        let cwd = PathBuf::from(self.cwd.decode()?);
        if !program.is_absolute() || !cwd.is_absolute() {
            return None;
        }
        let mut cmd = Command::new(program);
        cmd.env_clear()
            .current_dir(cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        for arg in self.args {
            cmd.arg(arg.decode()?);
        }
        let mut keys = HashSet::new();
        for (k, v) in self.env {
            let key = k.decode()?;
            if key.is_empty() || key.as_encoded_bytes().contains(&b'=') || !keys.insert(key.clone())
            {
                return None;
            }
            cmd.env(key, v.decode()?);
        }
        // Command uses case-insensitive environment keys on Windows.
        if cmd.get_envs().count() != keys.len() {
            return None;
        }
        Some((cmd, Duration::from_millis(self.budget_ms)))
    }
}
fn frame(input: &mut File) -> Option<Vec<u8>> {
    let mut len = [0; 4];
    input.read_exact(&mut len).ok()?;
    let n = u32::from_le_bytes(len);
    if !(1..=1048576).contains(&n) {
        return None;
    }
    let mut bytes = vec![0; n as usize];
    input.read_exact(&mut bytes).ok()?;
    Some(bytes)
}
impl Message<Value> {
    fn next_receipt(&mut self, kind: &str, body: Value) -> Vec<u8> {
        self.seq += 1;
        self.kind = kind.into();
        self.body = body;
        serde_json::to_vec(self).unwrap()
    }
    fn accepts<T>(&self, msg: &Message<T>, seq: u32, kind: &str) -> bool {
        msg.v == 1
            && msg.run == self.run
            && msg.file == self.file
            && msg.case == self.case
            && msg.lifetime == self.lifetime
            && msg.generation == self.generation
            && msg.seq == seq
            && msg.kind == kind
    }
    fn identity(args: impl Iterator<Item = OsString>) -> Option<Self> {
        let mut args = args.map(|x| x.into_string().ok());
        let mut id = || {
            args.next().flatten().filter(|s| {
                (1..=64).contains(&s.len())
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
            })
        };
        let msg = Self {
            v: 1,
            run: id()?,
            file: id()?,
            case: id()?.parse().ok()?,
            lifetime: id()?,
            generation: id()?.parse().ok()?,
            seq: 0,
            kind: String::new(),
            body: Value::Null,
        };
        (args.next().is_none() && msg.generation > 0).then_some(msg)
    }
}
// The same lock orders admission against owner loss. Once admission commits,
// spawn and mandatory cleanup are the lifecycle thread's responsibility even
// if the owner disappears before STARTED can be delivered.
struct Gate {
    cause: Option<&'static str>,
    wake: Option<Cancel>,
    start: Option<mpsc::Sender<Option<Vec<u8>>>>,
}
type Shared = Arc<Mutex<Gate>>;
fn seal(gate: &Shared, cause: &'static str) {
    let mut g = gate.lock().unwrap();
    if g.cause.is_none() {
        g.cause = Some(cause);
        g.start.take();
        if let Some(w) = g.wake.take() {
            let _ = w.signal();
        }
    }
}
pub(crate) struct Session {
    gate: Shared,
    pub cancel: Cancel,
    msg: Message<Value>,
    tx: mpsc::SyncSender<Vec<u8>>,
    started: bool,
    collected: bool,
    pub budget: Duration,
    pub end: Option<Instant>,
}
impl Session {
    fn send(&mut self, kind: &str, body: Value) {
        let data = self.msg.next_receipt(kind, body);
        if self.tx.try_send(data).is_err() {
            seal(&self.gate, "receiptLost");
        }
    }
    pub fn started(&mut self, pid: u32) {
        self.started = true;
        self.send("STARTED", json!({"pid":pid,"command":1}));
    }
    pub fn exit(&mut self, status: ExitStatus, forced: bool) {
        self.collected = true;
        #[cfg(unix)]
        let signal = std::os::unix::process::ExitStatusExt::signal(&status);
        #[cfg(windows)]
        let signal: Option<i32> = None;
        self.send(
            "EXIT",
            json!({"code":status.code(),"signal":signal,"forced":forced}),
        );
        self.send("COLLECTED", json!({"scope":"root"}));
    }
    fn cause(&self) -> Option<&'static str> {
        self.gate.lock().unwrap().cause
    }
    pub fn closing(&mut self, live: bool) -> Instant {
        let end = Instant::now() + self.budget;
        self.end = Some(end);
        if self.cause() == Some("dispose") {
            self.send("ACK", json!({"command":2}));
        }
        if live {
            self.send("INTERVENTION", json!({"scope":"root"}));
        }
        end
    }
}
// Serde also accepts positional arrays for named structs. The wire format
// permits objects only, including nested native strings. Decode the typed
// form first so duplicate fields cannot be collapsed by Value.
fn decode<T: serde::de::DeserializeOwned + Serialize>(bytes: &[u8]) -> Option<Message<T>> {
    let message = serde_json::from_slice::<Message<T>>(bytes).ok()?;
    let original = serde_json::from_slice::<Value>(bytes).ok()?;
    (serde_json::to_value(&message).ok()? == original).then_some(message)
}
fn commands(mut input: File, id: Message<Value>, gate: Shared) {
    let first = frame(&mut input);
    let Some(start) = gate.lock().unwrap().start.take() else {
        return;
    };
    if start.send(first).is_err() {
        return;
    }
    let valid = frame(&mut input)
        .and_then(|data| decode::<Dispose>(&data))
        .is_some_and(|msg| id.accepts(&msg, 2, "DISPOSE"));
    seal(&gate, if valid { "dispose" } else { "protocol" });
}
// The blocking monitor and the final admission check observe the same
// level-triggered descriptors. Neither consumes the owner's EOF or a signal.
#[cfg(unix)]
fn loss(interrupt: i32, timeout: i32) -> Option<&'static str> {
    let mut fds = [
        libc::pollfd {
            fd: 0,
            events: libc::POLLIN,
            revents: 0,
        },
        libc::pollfd {
            fd: 1,
            events: 0,
            revents: 0,
        },
        libc::pollfd {
            fd: interrupt,
            events: libc::POLLIN,
            revents: 0,
        },
    ];
    loop {
        let n = unsafe { libc::poll(fds.as_mut_ptr(), fds.len() as _, timeout) };
        if n == 0 {
            return None;
        }
        if n < 0 && io::Error::last_os_error().kind() == io::ErrorKind::Interrupted {
            continue;
        }
        return Some(if n < 0 {
            "monitorFailed"
        } else if fds[0].revents != 0 {
            "ownerLost"
        } else if fds[1].revents != 0 {
            "receiptLost"
        } else {
            "interrupted"
        });
    }
}

#[cfg(target_os = "linux")]
fn interruptions() -> io::Result<std::os::fd::OwnedFd> {
    use std::os::fd::FromRawFd;
    // Signals::block ran on the leader before creating any IO threads.
    // Child changes belong exclusively to the lifecycle waiter.
    unsafe {
        let mut set: libc::sigset_t = std::mem::zeroed();
        libc::sigemptyset(&mut set);
        for sig in [libc::SIGINT, libc::SIGTERM, libc::SIGHUP] {
            libc::sigaddset(&mut set, sig);
        }
        let fd = libc::signalfd(-1, &set, libc::SFD_CLOEXEC | libc::SFD_NONBLOCK);
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(std::os::fd::OwnedFd::from_raw_fd(fd))
    }
}
fn exchange(
    msg: Message<Value>,
    execute: impl FnOnce(Command, &mut Session) -> io::Result<()>,
) -> io::Result<bool> {
    // The helper has no diagnostic stream in this mode. Duplicate the two
    // private pipes without buffering or holding a standard stream lock at exit.
    #[cfg(unix)]
    let (input, mut output) = (
        File::from(io::stderr().as_fd().try_clone_to_owned()?),
        File::from(io::stdout().as_fd().try_clone_to_owned()?),
    );
    #[cfg(windows)]
    let (input, mut output) = (
        File::from(io::stderr().as_handle().try_clone_to_owned()?),
        File::from(io::stdout().as_handle().try_clone_to_owned()?),
    );
    let (wake, cancel) = Cancel::pair()?;
    let (start, rx) = mpsc::channel();
    let gate = Arc::new(Mutex::new(Gate {
        cause: None,
        wake: Some(wake),
        start: Some(start),
    }));
    let (tx, out) = mpsc::sync_channel::<Vec<u8>>(10);
    let (done, drain) = mpsc::channel();
    let g = gate.clone();
    thread::Builder::new().spawn(move || {
        for data in out {
            if output
                .write_all(&(data.len() as u32).to_le_bytes())
                .and_then(|_| output.write_all(&data))
                .is_err()
            {
                seal(&g, "receiptLost");
                return;
            }
        }
        let _ = done.send(());
    })?;
    let g = gate.clone();
    #[cfg(target_os = "linux")]
    let interrupt = Arc::new(interruptions()?);
    #[cfg(target_os = "linux")]
    let monitor = std::os::fd::AsRawFd::as_raw_fd(&*interrupt);
    #[cfg(target_os = "linux")]
    let worker_ref = Arc::clone(&interrupt);
    #[cfg(target_os = "macos")]
    let monitor = -1;
    #[cfg(unix)]
    thread::Builder::new().spawn(move || {
        #[cfg(target_os = "linux")]
        let _keep_alive = worker_ref;
        if let Some(reason) = loss(monitor, -1) {
            seal(&g, reason);
        }
    })?;
    #[cfg(windows)]
    if !owner_open() {
        seal(&g, "ownerLost");
    }
    #[cfg(windows)]
    thread::Builder::new().spawn(move || {
        let _ = crate::owner_closed();
        seal(&g, "ownerLost");
    })?;
    let mut s = Session {
        gate: gate.clone(),
        cancel,
        msg: msg.clone(),
        tx,
        started: false,
        collected: false,
        budget: Duration::from_secs(2),
        end: None,
    };
    s.send(
        "HELLO",
        json!({"capabilities":["root"],"stdio":"null","helperDeath":false}),
    );
    thread::Builder::new().spawn(move || commands(input, msg, gate))?;
    let launch = rx
        .recv()
        .ok()
        .flatten()
        .and_then(|data| decode::<Start>(&data))
        .filter(|m| s.msg.accepts(m, 1, "START"))
        .and_then(|m| m.body.launch());
    #[cfg(unix)]
    if let Some(reason) = loss(monitor, 0) {
        seal(&s.gate, reason);
    }
    let result = if let Some((cmd, budget)) = launch.filter(|_| s.cause().is_none()) {
        s.budget = budget;
        execute(cmd, &mut s)
    } else {
        Err(io::ErrorKind::InvalidInput.into())
    };
    if !s.started {
        s.send("START_FAILED", json!({"command":1}));
    }
    let cause = s.cause().unwrap_or(if s.started {
        "incomplete"
    } else {
        "startFailed"
    });
    let ok = result.is_ok() && cause == "dispose";
    s.send(
        "FINAL",
        json!({"cause":cause,"complete":ok,"treeEmpty":false,"collected":s.collected}),
    );
    let end = s.end.unwrap_or_else(|| Instant::now() + s.budget);
    drop(s.tx);
    Ok(drain
        .recv_timeout(end.saturating_duration_since(Instant::now()))
        .is_ok()
        && ok)
}
pub fn run(
    args: impl Iterator<Item = OsString>,
    execute: impl FnOnce(Command, &mut Session) -> io::Result<()>,
) -> bool {
    Message::identity(args).is_some_and(|msg| exchange(msg, execute).unwrap_or(false))
}

#[cfg(windows)]
fn owner_open() -> bool {
    use std::os::windows::io::AsRawHandle;
    use std::ptr::null_mut;
    // Peek only before starting the blocking reader: a second synchronous
    // operation on the same pipe could otherwise wait behind that read.
    let mut bytes = 0;
    let ok = unsafe {
        windows_sys::Win32::System::Pipes::PeekNamedPipe(
            io::stdin().as_raw_handle(),
            null_mut(),
            0,
            null_mut(),
            &mut bytes,
            null_mut(),
        )
    };
    ok != 0 && bytes == 0
}
