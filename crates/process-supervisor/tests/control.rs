//! Exercise the real helper across separate owner, command and receipt pipes.
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
#[cfg(windows)]
use std::fs::File as ChildStdin;
#[cfg(windows)]
use std::fs::File as ChildStdout;
#[cfg(unix)]
use std::process::{ChildStdin, ChildStdout};
use std::{
    io::{PipeWriter, Read, Write},
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};

fn native(value: &std::ffi::OsStr) -> Value {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        json!({"bytes":STANDARD.encode(value.as_bytes())})
    }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        json!({"wide":STANDARD.encode(value.encode_wide().flat_map(u16::to_le_bytes).collect::<Vec<_>>())})
    }
}
fn frame(seq: u32, kind: &str, body: Value) -> Value {
    json!({"v":1,"run":"run","file":"file","case":7,"lifetime":"request","generation":2,"seq":seq,"type":kind,"body":body})
}
fn start(mode: &str) -> Value {
    let exe = std::env::current_exe().unwrap();
    let argv: Vec<_> = ["--ignored", "--exact", "payload", "--nocapture"]
        .map(|s| native(s.as_ref()))
        .into();
    let mut env = vec![[native("MODE".as_ref()), native(mode.as_ref())]];
    if let Some(root) = std::env::var_os("SystemRoot") {
        env.push([native("SystemRoot".as_ref()), native(&root)]);
    }
    frame(
        1,
        "START",
        json!({"program":native(exe.as_os_str()),"args":argv,"cwd":native(exe.parent().unwrap().as_os_str()),"env":env,"stdio":"null","shutdown":"discard","require":"root","budgetMs":2000}),
    )
}
fn encode(value: Value) -> Vec<u8> {
    let data = serde_json::to_vec(&value).unwrap();
    let mut result = (data.len() as u32).to_le_bytes().to_vec();
    result.extend(data);
    result
}
struct Peer {
    version: u8,
    owner: Option<ChildStdin>,
    commands: PipeWriter,
    replies: ChildStdout,
    seq: u32,
}
impl Peer {
    fn send(&mut self, mut value: Value) {
        value["v"] = json!(self.version);
        self.commands.write_all(&encode(value)).unwrap();
    }
    fn receive(&mut self, kind: &str) -> Value {
        let mut len = [0; 4];
        self.replies.read_exact(&mut len).unwrap();
        let n = u32::from_le_bytes(len);
        assert!((1..=1048576).contains(&n));
        let mut data = vec![0; n as usize];
        self.replies.read_exact(&mut data).unwrap();
        let value: Value = serde_json::from_slice(&data).unwrap();
        self.seq += 1;
        let mut expected = frame(self.seq, kind, value["body"].clone());
        expected["v"] = json!(self.version);
        assert_eq!(value, expected);
        value["body"].clone()
    }
    fn dispose(&mut self) {
        self.send(frame(2, "DISPOSE", json!({})));
        self.receive("ACK");
    }
}
#[cfg(windows)]
fn duplex(overlapped: bool) -> (std::fs::File, Stdio) {
    use std::hash::BuildHasher;
    use std::os::windows::{fs::OpenOptionsExt, io::FromRawHandle};
    use windows_sys::Win32::{
        Foundation::INVALID_HANDLE_VALUE,
        Storage::FileSystem::{
            FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_FLAG_OVERLAPPED, PIPE_ACCESS_DUPLEX,
        },
        System::Pipes::{CreateNamedPipeW, PIPE_REJECT_REMOTE_CLIENTS},
    };
    // Connect locally before inheritance. The test end stays synchronous;
    // the helper receives the same duplex, overlapped client as Node/libuv.
    let name = format!(
        r"\\.\pipe\supervisor-{}-{}",
        std::process::id(),
        std::hash::RandomState::new().hash_one(0u32)
    );
    let wide: Vec<_> = name.encode_utf16().chain([0]).collect();
    let server = unsafe {
        CreateNamedPipeW(
            wide.as_ptr(),
            PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_REJECT_REMOTE_CLIENTS,
            1,
            65536,
            65536,
            0,
            std::ptr::null(),
        )
    };
    assert_ne!(server, INVALID_HANDLE_VALUE);
    let peer = unsafe { std::fs::File::from_raw_handle(server) };
    let client = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .custom_flags(if overlapped { FILE_FLAG_OVERLAPPED } else { 0 })
        .open(name)
        .unwrap();
    (peer, Stdio::from(client))
}
#[cfg(windows)]
fn launch_peer() -> (std::process::Child, Peer) {
    launch_version(1)
}
fn launch_version(version: u8) -> (std::process::Child, Peer) {
    let (read, commands) = std::io::pipe().unwrap();
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_process-supervisor"));
    cmd.args([
        &format!("--control-v{version}"),
        "run",
        "file",
        "7",
        "request",
        "2",
    ])
    .env("MUST_NOT_LEAK", "1");
    #[cfg(unix)]
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped());
    #[cfg(windows)]
    let (owner, input) = duplex(true);
    #[cfg(windows)]
    let (replies, output) = duplex(true);
    #[cfg(windows)]
    cmd.stdin(input).stdout(output);
    cmd.stderr(read);
    let child = cmd.spawn().unwrap();
    drop(cmd);
    #[cfg(unix)]
    let (child, owner, replies) = {
        let mut c = child;
        let owner = c.stdin.take().unwrap();
        let replies = c.stdout.take().unwrap();
        (c, owner, replies)
    };
    let peer = Peer {
        version,
        owner: Some(owner),
        commands,
        replies,
        seq: 0,
    };
    (child, peer)
}
fn scenario(ok: bool, action: impl FnOnce(&mut Peer) + Send + 'static) {
    scenario_version(1, ok, action)
}
fn scenario_version(version: u8, ok: bool, action: impl FnOnce(&mut Peer) + Send + 'static) {
    let (mut child, mut peer) = launch_version(version);
    let (tx, rx) = mpsc::channel();
    let t = thread::spawn(move || {
        let hello = peer.receive("HELLO");
        if version == 2 {
            assert_eq!(hello["interventions"], true);
        } else {
            assert!(hello.get("interventions").is_none());
        }
        action(&mut peer);
        match peer.replies.read(&mut [0]) {
            Ok(0) => (),
            Err(e) if cfg!(windows) && e.kind() == std::io::ErrorKind::BrokenPipe => (),
            other => panic!("expected receipt EOF, got {other:?}"),
        }
        let _ = tx.send(());
    });
    if rx.recv_timeout(Duration::from_secs(6)).is_err() {
        let _ = child.kill();
        let _ = child.wait();
        t.join().unwrap();
        panic!("protocol timeout");
    }
    t.join().unwrap();
    assert_eq!(child.wait().unwrap().success(), ok);
}

#[cfg(windows)]
#[test]
fn owner_close_after_hello_precedes_complete_start() {
    for _ in 0..16 {
        scenario(false, |p| {
            let bytes = encode(start("hold"));
            drop(p.owner.take());
            // The helper may have already closed its command reader.
            if let Err(e) = p.commands.write_all(&bytes) {
                assert_eq!(e.kind(), std::io::ErrorKind::BrokenPipe);
            }
            p.receive("START_FAILED");
            let receipt = p.receive("FINAL");
            assert_eq!(receipt["cause"], "ownerLost");
            assert_eq!(receipt["collected"], false);
        });
    }
}

#[cfg(windows)]
#[test]
fn complete_queued_start_cannot_outlive_owner() {
    let (read, mut commands) = std::io::pipe().unwrap();
    let (owner, input) = duplex(true);
    let (replies, output) = duplex(true);
    let bytes = encode(start("hold"));
    assert!(bytes.len() < 4096);
    commands.write_all(&bytes).unwrap();
    drop(owner);
    let mut child = Command::new(env!("CARGO_BIN_EXE_process-supervisor"))
        .args(["--control-v1", "run", "file", "7", "request", "2"])
        .stdin(input)
        .stdout(output)
        .stderr(read)
        .spawn()
        .unwrap();
    let mut peer = Peer {
        version: 1,
        owner: None,
        commands,
        replies,
        seq: 0,
    };
    peer.receive("HELLO");
    peer.receive("START_FAILED");
    assert_eq!(peer.receive("FINAL")["cause"], "ownerLost");
    assert!(!child.wait().unwrap().success());
}

#[cfg(windows)]
#[test]
fn synchronous_receipts_are_rejected_before_hello() {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::{Foundation::WAIT_OBJECT_0, System::Threading::WaitForSingleObject};
    let (read, _commands) = std::io::pipe().unwrap();
    let (_owner, input) = duplex(true);
    let (mut replies, output) = duplex(false);
    let mut child = Command::new(env!("CARGO_BIN_EXE_process-supervisor"))
        .args(["--control-v1", "run", "file", "7", "request", "2"])
        .stdin(input)
        .stdout(output)
        .stderr(read)
        .spawn()
        .unwrap();
    let observed = unsafe { WaitForSingleObject(child.as_raw_handle(), 4000) };
    if observed != WAIT_OBJECT_0 {
        let _ = child.kill();
    }
    let status = child.wait().unwrap();
    assert_eq!(observed, WAIT_OBJECT_0);
    assert!(!status.success());
    match replies.read(&mut [0]) {
        Ok(0) => (),
        Err(e) if e.kind() == std::io::ErrorKind::BrokenPipe => (),
        other => panic!("expected rejection before HELLO: {other:?}"),
    }
}

#[cfg(windows)]
#[test]
fn receipt_disconnect_reclaims_idle_root_without_owner_eof() {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::{
        Foundation::{WAIT_OBJECT_0, WAIT_TIMEOUT},
        System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject},
    };
    let (mut child, mut peer) = launch_peer();
    peer.receive("HELLO");
    peer.send(start("hold"));
    let pid = u32::try_from(peer.receive("STARTED")["pid"].as_u64().unwrap()).unwrap();
    // Retain an independent witness before disconnecting the receipt reader.
    let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
    assert!(!handle.is_null());
    let root = unsafe { OwnedHandle::from_raw_handle(handle) };
    assert_eq!(
        unsafe { WaitForSingleObject(root.as_raw_handle(), 0) },
        WAIT_TIMEOUT
    );
    drop(peer.replies);
    let observed = unsafe { WaitForSingleObject(child.as_raw_handle(), 4000) };
    let root_state = unsafe { WaitForSingleObject(root.as_raw_handle(), 0) };
    // Cleanup must not manufacture the evidence checked below.
    drop(peer.owner);
    drop(peer.commands);
    if unsafe { WaitForSingleObject(child.as_raw_handle(), 3000) } != WAIT_OBJECT_0 {
        let _ = child.kill();
    }
    let status = child.wait().unwrap();
    assert_eq!((observed, root_state), (WAIT_OBJECT_0, WAIT_OBJECT_0));
    assert!(!status.success());
}
#[test]
#[ignore = "payload for protocol controls"]
fn payload() {
    assert!(std::env::var_os("MUST_NOT_LEAK").is_none());
    assert_eq!(
        std::env::current_dir().unwrap().canonicalize().unwrap(),
        std::env::current_exe()
            .unwrap()
            .parent()
            .unwrap()
            .canonicalize()
            .unwrap()
    );
    #[cfg(any(windows, target_os = "linux"))]
    if std::env::var("MODE").unwrap() == "spawn-leaf" {
        descendants::spawn_leaf();
    }
    if std::env::var("MODE").unwrap() == "hold" {
        let (_tx, rx) = mpsc::channel::<()>();
        let _ = rx.recv_timeout(Duration::from_secs(12));
    }
    std::process::exit(37);
}
#[cfg(any(windows, target_os = "linux"))]
#[path = "control/descendants.rs"]
mod descendants;
#[test]
fn framed_start_exit_and_dispose() {
    scenario(true, |p| {
        let bytes = encode(start("exit"));
        for b in bytes.chunks(3) {
            p.commands.write_all(b).unwrap();
        }
        p.receive("STARTED");
        assert_eq!(p.receive("EXIT")["code"], 37);
        p.receive("COLLECTED");
        p.dispose();
        let receipt = p.receive("FINAL");
        assert_eq!(receipt["complete"], true);
        assert_eq!(receipt["treeEmpty"], false);
        assert!(receipt.get("interventions").is_none());
    });
}
#[test]
fn premature_owner_loss_wins_over_partial_frame() {
    scenario(false, |p| {
        p.send(start("hold"));
        p.receive("STARTED");
        p.commands.write_all(&[42, 0]).unwrap();
        drop(p.owner.take());
        p.receive("INTERVENTION");
        p.receive("EXIT");
        p.receive("COLLECTED");
        let result = p.receive("FINAL");
        assert_eq!(result["cause"], "ownerLost");
    });
}
#[test]
fn dispose_live_root() {
    scenario(true, |p| {
        p.send(start("hold"));
        p.receive("STARTED");
        p.dispose();
        p.receive("INTERVENTION");
        assert_eq!(p.receive("EXIT")["forced"], true);
        p.receive("COLLECTED");
        assert_eq!(p.receive("FINAL")["complete"], true);
    });
}
#[path = "control/journal.rs"]
mod journal;
#[test]
fn reject_before_spawn() {
    for field in [
        "run",
        "file",
        "case",
        "lifetime",
        "generation",
        "seq",
        "v",
        "type",
        "extra",
    ] {
        scenario(false, move |p| {
            let mut value = start("exit");
            value[field] = json!(42);
            p.commands.write_all(&encode(value)).unwrap();
            p.receive("START_FAILED");
            assert_eq!(p.receive("FINAL")["complete"], false);
        });
    }
}

#[test]
fn reject_invalid_launch_spec() {
    for mutation in [
        "capability",
        "key",
        "name",
        "cwd",
        "nul",
        "base64",
        "budget",
        "stdio",
        "shutdown",
        "unknown",
        "missing",
    ] {
        scenario(false, move |p| {
            let mut msg = start("exit");
            let b = &mut msg["body"];
            match mutation {
                "capability" => b["require"] = json!("tree"),
                "key" => {
                    let item = b["env"][0].clone();
                    b["env"].as_array_mut().unwrap().push(item);
                }
                "name" => b["env"][0][0] = native("A=B".as_ref()),
                "cwd" => b["cwd"] = native(".".as_ref()),
                "nul" => b["args"][0] = native("a\0b".as_ref()),
                "base64" => b["program"] = json!({"bytes":"!"}),
                "budget" => b["budgetMs"] = json!(0),
                "stdio" => b["stdio"] = json!("inherit"),
                "shutdown" => b["shutdown"] = json!("graceful"),
                "missing" => {
                    b["program"] = native(
                        std::env::current_exe()
                            .unwrap()
                            .with_file_name("nonexistent-supervisor-test-binary.exe")
                            .as_os_str(),
                    )
                }
                _ => b["other"] = json!(0),
            }
            p.send(msg);
            p.receive("START_FAILED");
            assert_eq!(p.receive("FINAL")["complete"], false);
        });
    }
}

#[test]
fn owner_loss_before_complete_start() {
    scenario(false, |p| {
        p.commands.write_all(&[9, 0, 0, 0, b'{']).unwrap();
        drop(p.owner.take());
        p.receive("START_FAILED");
        assert_eq!(p.receive("FINAL")["cause"], "ownerLost");
    });
}

#[test]
fn invalid_framing() {
    for bytes in [
        vec![0; 4],
        1048577u32.to_le_bytes().to_vec(),
        vec![1, 0, 0, 0, 255],
        vec![2, 0, 0, 0, b'[', b']'],
    ] {
        scenario(false, move |p| {
            p.commands.write_all(&bytes).unwrap();
            p.receive("START_FAILED");
            assert_eq!(p.receive("FINAL")["complete"], false);
        });
    }
}

#[test]
fn stale_disposal_is_not_an_acknowledged_command() {
    scenario(false, |p| {
        p.send(start("hold"));
        p.receive("STARTED");
        let mut invalid = frame(2, "DISPOSE", json!({}));
        invalid["generation"] = json!(1);
        p.send(invalid);
        p.receive("INTERVENTION");
        p.receive("EXIT");
        p.receive("COLLECTED");
        let receipt = p.receive("FINAL");
        assert_eq!(receipt["cause"], "protocol");
        assert_eq!(receipt["complete"], false);
    });
}

#[cfg(unix)]
#[test]
fn closed_owner_beats_queued_start() {
    let (read, mut write) = std::io::pipe().unwrap();
    write.write_all(&encode(start("exit"))).unwrap();
    let child = Command::new(env!("CARGO_BIN_EXE_process-supervisor"))
        .args(["--control-v1", "run", "file", "7", "request", "2"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(read)
        .spawn()
        .unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(!output.status.success());
    let mut bytes = &output.stdout[..];
    for kind in ["HELLO", "START_FAILED", "FINAL"] {
        let mut len = [0; 4];
        bytes.read_exact(&mut len).unwrap();
        let (data, rest) = bytes.split_at(u32::from_le_bytes(len) as usize);
        let receipt: Value = serde_json::from_slice(data).unwrap();
        assert_eq!(receipt["type"], kind);
        bytes = rest;
    }
    assert!(bytes.is_empty());
}

#[cfg(target_os = "linux")]
#[test]
fn interrupt_before_start() {
    let (read, _write) = std::io::pipe().unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_process-supervisor"))
        .args(["--control-v1", "run", "file", "7", "request", "2"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(read)
        .spawn()
        .unwrap();
    let owner = child.stdin.take().unwrap();
    let mut len = [0; 4];
    child.stdout.as_mut().unwrap().read_exact(&mut len).unwrap();
    assert_eq!(unsafe { libc::kill(child.id() as i32, libc::SIGTERM) }, 0);
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });
    let result = rx.recv_timeout(Duration::from_secs(4)).unwrap().unwrap();
    drop(owner);
    assert!(!result.status.success());
    assert!(result.stdout.windows(11).any(|b| b == b"interrupted"));
}
