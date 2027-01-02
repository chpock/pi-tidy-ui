use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::{
    fs, io,
    os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd},
    process::{Command, ExitStatus},
    time::Instant,
};

fn reference(pid: i32) -> io::Result<OwnedFd> {
    // No libc version requirement for the pidfd wrappers. Linux returns a fresh CLOEXEC fd.
    let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0u32) };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { OwnedFd::from_raw_fd(fd as RawFd) })
}

fn interest(fd: RawFd) -> libc::pollfd {
    libc::pollfd {
        fd,
        events: libc::POLLIN,
        revents: 0,
    }
}

fn ready(fds: &mut [libc::pollfd], deadline: Option<Instant>) -> io::Result<()> {
    loop {
        let timeout = match deadline {
            None => -1,
            Some(end) => {
                let left = end.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return Err(io::ErrorKind::TimedOut.into());
                }
                left.as_nanos().div_ceil(1_000_000).min(i32::MAX as u128) as i32
            }
        };
        // The array and all corresponding handles stay live across the blocking call.
        let count = unsafe { libc::poll(fds.as_mut_ptr(), fds.len() as _, timeout) };
        if count < 0 {
            let error = io::Error::last_os_error();
            if error.kind() == io::ErrorKind::Interrupted {
                continue;
            }
            return Err(error);
        }
        if count == 0 {
            continue;
        }
        if fds
            .iter()
            .any(|f| f.revents & (libc::POLLERR | libc::POLLNVAL) != 0)
        {
            return Err(io::Error::other("invalid process wait registration"));
        }
        return Ok(());
    }
}

// One thread owns every wait. Block signals before spawning; the payload
// receives the caller's mask, not the supervisor's event subscriptions.
pub(crate) struct Signals(OwnedFd, libc::sigset_t);
impl Signals {
    fn interest(&self) -> libc::pollfd {
        interest(self.0.as_raw_fd())
    }
    pub fn block() -> io::Result<Self> {
        // Install before any pipe workers. They inherit the blocked set;
        // only the initial thread spawns children and consumes signals.
        unsafe {
            let mut set: libc::sigset_t = std::mem::zeroed();
            let mut previous: libc::sigset_t = std::mem::zeroed();
            libc::sigemptyset(&mut set);
            for sig in [libc::SIGCHLD, libc::SIGINT, libc::SIGTERM, libc::SIGHUP] {
                libc::sigaddset(&mut set, sig);
            }
            if libc::sigprocmask(libc::SIG_BLOCK, &set, &mut previous) < 0 {
                return Err(io::Error::last_os_error());
            }
            if libc::signal(libc::SIGCHLD, libc::SIG_DFL) == libc::SIG_ERR {
                return Err(io::Error::last_os_error());
            }
            let fd = libc::signalfd(-1, &set, libc::SFD_CLOEXEC | libc::SFD_NONBLOCK);
            if fd < 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(Self(OwnedFd::from_raw_fd(fd), previous))
        }
    }
    fn restore_for_child(&self, cmd: &mut Command) {
        let previous = self.1;
        unsafe {
            cmd.pre_exec(move || {
                if libc::sigprocmask(libc::SIG_SETMASK, &previous, std::ptr::null_mut()) < 0 {
                    return Err(io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    fn read(&self) -> io::Result<i32> {
        let mut info = std::mem::MaybeUninit::<libc::signalfd_siginfo>::uninit();
        let size = std::mem::size_of_val(&info);
        // signalfd returns whole records, never partial signal data.
        let n = unsafe { libc::read(self.0.as_raw_fd(), info.as_mut_ptr().cast(), size) };
        if n < 0 {
            return Err(io::Error::last_os_error());
        }
        if n as usize != size {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        Ok(unsafe { info.assume_init() }.ssi_signo as i32)
    }
}

// Only used in a private, single-workload supervisor. No other code may collect
// children, install SIG_IGN for SIGCHLD or spawn unrelated workloads here.
pub fn prepare() -> io::Result<()> {
    drop(reference(std::process::id() as i32)?);
    if fs::read_link("/proc/self")?.to_str() != Some(std::process::id().to_string().as_str()) {
        return Err(io::Error::other("incompatible procfs PID coordinates"));
    }
    if !children()?.is_empty() {
        return Err(io::Error::other("supervisor already has children"));
    }
    if unsafe { libc::prctl(libc::PR_SET_CHILD_SUBREAPER, 1, 0, 0, 0) } == -1 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn children() -> io::Result<Vec<i32>> {
    let mut children = Vec::new();
    // Only the leader ever spawns. Missing CONFIG_PROC_CHILDREN is an admission error.
    let row = fs::read_to_string("/proc/thread-self/children")?;
    for raw in row.split_ascii_whitespace() {
        let pid = raw.parse::<i32>().map_err(io::Error::other)?;
        if pid <= 0 {
            return Err(io::Error::other("invalid child identity"));
        }
        children.push(pid);
    }
    Ok(children)
}

// A snapshot cannot establish authority. Pin the lifetime first, then verify
// direct parentage in this PID coordinate system. No waits during this pass.
fn terminate(
    pid: i32,
    member: bool,
    after_exit: bool,
    journal: &mut crate::journal::Journal,
) -> io::Result<OwnedFd> {
    let fd = reference(pid)?;
    let status = fs::read(format!("/proc/{pid}/stat"))?;
    // comm may contain closing parentheses, newlines and non-UTF-8 bytes.
    let parent = status
        .rsplit(|b| *b == b')')
        .next()
        .and_then(|tail| std::str::from_utf8(tail).ok())
        .and_then(|s| s.split_ascii_whitespace().nth(1))
        .and_then(|s| s.parse::<u32>().ok());
    if parent != Some(std::process::id()) {
        return Err(io::Error::other("unverified child"));
    }
    let result = journal.kill(member.then_some(pid), after_exit, || {
        let rc = unsafe {
            libc::syscall(
                libc::SYS_pidfd_send_signal,
                fd.as_raw_fd(),
                libc::SIGKILL,
                std::ptr::null::<libc::siginfo_t>(),
                0u32,
            )
        };
        if rc < 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    });
    if let Err(err) = result
        && err.raw_os_error() != Some(libc::ESRCH)
    {
        return Err(err);
    }
    Ok(fd)
}

struct Scope {
    root: i32,
    exit: Option<ExitStatus>,
    collected: usize,
    forced: bool,
    text_events: bool,
}

impl Scope {
    // Drain every available status after a notification: SIGCHLD can coalesce.
    // Reap adopted orphans during normal execution too, without killing them.
    fn drain(
        &mut self,
        end: Option<Instant>,
        mut journal: Option<&mut crate::journal::Journal>,
    ) -> io::Result<bool> {
        loop {
            if end.is_some_and(|e| Instant::now() >= e) {
                return Err(io::ErrorKind::TimedOut.into());
            }
            let mut raw = 0;
            let pid = unsafe {
                libc::waitpid(
                    -1,
                    &mut raw,
                    libc::WNOHANG | libc::__WALL | libc::WUNTRACED | libc::WCONTINUED,
                )
            };
            if pid == 0 {
                return Ok(false);
            }
            if pid < 0 {
                let err = io::Error::last_os_error();
                match err.raw_os_error() {
                    Some(libc::ECHILD) if self.exit.is_some() => return Ok(true),
                    Some(libc::EINTR) => continue,
                    _ => return Err(err),
                }
            }
            if libc::WIFSTOPPED(raw) || libc::WIFCONTINUED(raw) {
                if self.text_events && end.is_none() && pid == self.root && self.exit.is_none() {
                    use std::io::Write;
                    if libc::WIFSTOPPED(raw) {
                        writeln!(io::stdout(), "stopped {}", libc::WSTOPSIG(raw))?;
                    } else {
                        writeln!(io::stdout(), "continued")?;
                    }
                }
                continue;
            }
            if let Some(j) = journal.as_deref_mut() {
                j.collected(pid);
            }
            if pid == self.root && self.exit.is_none() {
                self.exit = Some(ExitStatus::from_raw(raw));
            } else {
                self.collected += 1;
            }
        }
    }

    fn running(&mut self, signals: &Signals) -> io::Result<()> {
        loop {
            let mut fds = [signals.interest(), interest(libc::STDIN_FILENO)];
            ready(&mut fds, None)?;
            if fds[1].revents != 0 {
                return crate::owner_closed();
            }
            let sig = signals.read()?;
            if sig != libc::SIGCHLD {
                return Err(io::Error::other("interrupted"));
            }
            let pending = self.exit.is_none();
            self.drain(None, None)?;
            if pending && let Some(status) = self.exit {
                crate::report_exit(status, false)?;
            }
        }
    }

    // Sealed. A surviving grandchild can be adopted during every pass. Only
    // ECHILD after collection certifies that no private children remain.
    fn reclaim(
        &mut self,
        signals: &Signals,
        end: Instant,
        journal: &mut crate::journal::Journal,
    ) -> io::Result<()> {
        while !self.drain(Some(end), Some(journal))? {
            // SIGCHLD covers all ordinary children. Keep at most one pidfd for
            // an additional wakeup, never a descriptor per adopted process.
            let mut witness = None;
            let mut failure = None;
            for pid in children()? {
                let root = self.exit.is_none() && pid == self.root;
                match terminate(pid, !root, self.exit.is_some(), journal) {
                    Ok(fd) => {
                        self.forced |= root;
                        if witness.is_none() {
                            witness = Some(fd);
                        }
                    }
                    Err(err) => {
                        failure.get_or_insert(err);
                    }
                }
            }
            if let Some(err) = failure {
                return Err(err);
            }
            let mut fds = [
                signals.interest(),
                interest(witness.as_ref().map_or(-1, AsRawFd::as_raw_fd)),
            ];
            ready(&mut fds, Some(end))?;
            if fds[0].revents != 0 {
                signals.read()?;
            }
        }
        Ok(())
    }
}

pub fn run(mut cmd: Command, budget: std::time::Duration) -> io::Result<()> {
    prepare()?;
    let signals = Signals::block()?;
    signals.restore_for_child(&mut cmd);
    let child = cmd.spawn()?;
    let mut scope = Scope {
        root: child.id() as i32,
        exit: None,
        collected: 0,
        forced: false,
        text_events: true,
    };
    // Never wait through Child after handing ownership to drain().
    drop(child);
    let outcome = scope.running(&signals);
    let pending = scope.exit.is_none();
    let cleanup = scope.reclaim(&signals, Instant::now() + budget, &mut Default::default());
    if let Err(error) = cleanup {
        return Err(io::Error::other(format!(
            "incomplete cleanup: {error}; prior: {outcome:?}"
        )));
    }
    outcome?;
    if pending {
        crate::report_exit(scope.exit.expect("collected root"), scope.forced)?;
    }
    use std::io::Write;
    writeln!(io::stdout(), "empty collected={}", scope.collected)
}

pub fn controlled(
    mut cmd: Command,
    signals: Signals,
    s: &mut crate::control::Session,
) -> io::Result<()> {
    prepare()?;
    signals.restore_for_child(&mut cmd);
    let child = cmd.spawn()?;
    let mut scope = Scope {
        root: child.id() as i32,
        exit: None,
        collected: 0,
        forced: false,
        text_events: false,
    };
    s.started(child.id());
    drop(child);
    let result = (|| -> io::Result<()> {
        loop {
            let mut fds = [signals.interest(), interest(s.cancel.raw())];
            ready(&mut fds, None)?;
            if fds[1].revents != 0 {
                return Ok(());
            }
            if signals.read()? != libc::SIGCHLD {
                return Err(io::ErrorKind::Interrupted.into());
            }
            let pending = scope.exit.is_none();
            scope.drain(None, None)?;
            if pending && let Some(status) = scope.exit {
                s.exit(status, false);
            }
        }
    })();
    let pending = scope.exit.is_none();
    let end = s.closing(pending);
    let cleanup = scope.reclaim(&signals, end, &mut s.journal);
    if pending && let Some(status) = scope.exit {
        s.exit(status, scope.forced);
    }
    cleanup.and(result)
}
