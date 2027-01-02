use std::{
    io::{BufRead, BufReader, Read},
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc::{Receiver, channel},
    thread,
    time::Duration,
};
#[path = "lifecycle/ownership.rs"]
mod ownership;

fn command(behavior: &str) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_process-supervisor"));
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd.arg(std::env::current_exe().unwrap())
        .args(["--ignored", "--exact", "payload", "--nocapture"])
        .env("SUPERVISOR_FIXTURE", behavior);
    cmd
}
fn lines(stream: impl Read + Send + 'static) -> Receiver<Option<String>> {
    let (tx, rx) = channel();
    thread::spawn(move || {
        for line in BufReader::new(stream).lines() {
            if tx.send(Some(line.unwrap())).is_err() {
                return;
            }
        }
        let _ = tx.send(None);
    });
    rx
}
// Observe without collecting. Even after both streams close, Run must retain
// the original Child for emergency termination until exit is confirmed.
#[cfg(unix)]
fn exit_notification(child: &Child) -> Receiver<std::io::Result<()>> {
    let pid = child.id();
    let (tx, rx) = channel();
    thread::spawn(move || {
        loop {
            let mut status = std::mem::MaybeUninit::<libc::siginfo_t>::uninit();
            if unsafe {
                libc::waitid(
                    libc::P_PID,
                    pid,
                    status.as_mut_ptr(),
                    libc::WEXITED | libc::WNOWAIT,
                )
            } == 0
            {
                let _ = tx.send(Ok(()));
                break;
            }
            let e = std::io::Error::last_os_error();
            if e.kind() != std::io::ErrorKind::Interrupted {
                let _ = tx.send(Err(e));
                break;
            }
        }
    });
    rx
}
#[cfg(windows)]
fn exit_notification(child: &Child) -> Receiver<std::io::Result<()>> {
    use std::os::windows::io::{AsHandle, AsRawHandle};
    use windows_sys::Win32::{
        Foundation::WAIT_OBJECT_0,
        System::Threading::{INFINITE, WaitForSingleObject},
    };
    let handle = child.as_handle().try_clone_to_owned().unwrap();
    let (tx, rx) = channel();
    thread::spawn(move || {
        let result = unsafe { WaitForSingleObject(handle.as_raw_handle(), INFINITE) };
        let _ = tx.send(if result == WAIT_OBJECT_0 {
            Ok(())
        } else {
            Err(std::io::Error::last_os_error())
        });
    });
    rx
}
use std::sync::{Arc, Mutex};
struct Run {
    child: Arc<Mutex<Child>>,
    owner: Option<ChildStdin>,
    out: Receiver<Option<String>>,
    exit: Option<Receiver<std::io::Result<()>>>,
    err: Receiver<Option<String>>,
}
impl Run {
    // The deadline protects the whole scenario, including EOF and exit. Only
    // the outer owner holds termination authority; no per-step timer resets.
    fn check(cmd: &mut Command, success: bool, scenario: impl FnOnce(&mut Self) + Send + 'static) {
        let mut child = cmd.spawn().unwrap();
        let mut run = Self {
            owner: child.stdin.take(),
            exit: Some(exit_notification(&child)),
            out: lines(child.stdout.take().unwrap()),
            err: lines(child.stderr.take().unwrap()),
            child: Arc::new(Mutex::new(child)),
        };
        let authority = Arc::clone(&run.child);
        let (tx, rx) = channel();
        let work = thread::spawn(move || {
            scenario(&mut run);
            assert_eq!(run.next(&run.out), None);
            assert_eq!(run.next(&run.err), None);
            run.wait_exit();
            let _ = tx.send(());
        });
        match rx.recv_timeout(Duration::from_secs(6)) {
            Ok(()) => {
                work.join().unwrap();
                assert_eq!(authority.lock().unwrap().wait().unwrap().success(), success);
            }
            Err(reason) => {
                let _ = authority.lock().unwrap().kill();
                thread::spawn(move || {
                    let _ = authority.lock().unwrap().wait();
                });
                if reason == std::sync::mpsc::RecvTimeoutError::Disconnected {
                    work.join().unwrap();
                }
                panic!("scenario did not complete: {reason}");
            }
        }
    }
    fn next(&self, stream: &Receiver<Option<String>>) -> Option<String> {
        stream.recv().expect("missing process or EOF notification")
    }
    fn wait_exit(&mut self) {
        if let Some(exit) = self.exit.take() {
            exit.recv().unwrap().unwrap();
        }
    }
    fn release(&mut self) {
        drop(self.owner.take());
    }
}

// Invoke this fixture explicitly as a subprocess, never as a passing test.
#[test]
#[ignore = "payload for lifecycle controls"]
fn payload() {
    match std::env::var("SUPERVISOR_FIXTURE").unwrap().as_str() {
        role @ ("leaf" | "parent" | "nested") => ownership::fixture(role),
        "exit" => std::process::exit(37),
        "held" => {
            eprintln!("held");
            let (_sender, receiver) = channel::<()>();
            let _ = receiver.recv_timeout(Duration::from_secs(12));
            std::process::exit(9);
        }
        #[cfg(target_os = "linux")]
        "orphans" => {
            for _ in 0..20 {
                // Drop the process reference only after observing the kernel's
                // stop status. Exit transfers collection to the subreaper.
                let child = Command::new(std::env::current_exe().unwrap())
                    .args(["--ignored", "--exact", "payload", "--nocapture"])
                    .env("SUPERVISOR_FIXTURE", "stop")
                    .spawn()
                    .unwrap();
                let pid = child.id() as i32;
                let mut status = 0;
                assert_eq!(
                    unsafe { libc::waitpid(pid, &mut status, libc::WUNTRACED) },
                    pid
                );
                assert!(libc::WIFSTOPPED(status));
                drop(child);
            }
            std::process::exit(23);
        }
        #[cfg(target_os = "linux")]
        "stop" => unsafe {
            // A stopped process cannot run a watchdog thread. Arm an independent
            // kernel kill before stopping, even if both test and supervisor die.
            let mut event: libc::sigevent = std::mem::zeroed();
            event.sigev_notify = libc::SIGEV_SIGNAL;
            event.sigev_signo = libc::SIGKILL;
            let mut timer = std::ptr::null_mut();
            assert_eq!(
                libc::timer_create(libc::CLOCK_MONOTONIC, &mut event, &mut timer),
                0
            );
            let mut limit: libc::itimerspec = std::mem::zeroed();
            limit.it_value.tv_sec = 12;
            assert_eq!(
                libc::timer_settime(timer, 0, &limit, std::ptr::null_mut()),
                0
            );
            assert!(libc::setsid() > 0);
            assert_eq!(libc::prctl(libc::PR_SET_NAME, c"\xffname)".as_ptr()), 0);
            // Target the calling thread: process-directed SIGSTOP can reach
            // the test harness thread while this one still executes exit(3).
            assert_eq!(libc::raise(libc::SIGSTOP), 0);
            std::process::exit(3);
        },
        #[cfg(windows)]
        "orphan" => {
            let _child = Command::new(std::env::current_exe().unwrap())
                .args(["--ignored", "--exact", "payload", "--nocapture"])
                .env("SUPERVISOR_FIXTURE", "held")
                .spawn()
                .unwrap();
            std::process::exit(23);
        }
        _ => panic!("unexpected fixture mode"),
    }
}
#[test]
fn original_status_precedes_release() {
    Run::check(&mut command("exit"), true, |run| {
        assert_eq!(run.next(&run.out).as_deref(), Some("exit 37 forced=false"));
        let status = run.child.lock().unwrap().try_wait().unwrap();
        assert!(status.is_none());
        run.release();
        #[cfg(target_os = "linux")]
        let expected = "empty collected=0";
        #[cfg(windows)]
        let expected = "empty active=0";
        #[cfg(target_os = "macos")]
        let expected = "root only";
        assert_eq!(run.next(&run.out).as_deref(), Some(expected));
    });
}
#[test]
fn owner_loss_terminates_running_root() {
    Run::check(&mut command("held"), true, |run| {
        assert_eq!(run.next(&run.err).as_deref(), Some("held"));
        run.release();
        assert!(run.next(&run.out).unwrap().ends_with("forced=true"));
        assert!(run.next(&run.out).is_some());
    });
}
#[test]
fn launch_failure_cannot_authorize_reuse() {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_process-supervisor"));
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .arg(std::env::current_exe().unwrap().join("missing.exe"));
    Run::check(&mut cmd, false, |run| {
        assert!(run.next(&run.err).is_some());
    });
}
#[cfg(target_os = "linux")]
#[test]
fn inherited_ignore_does_not_discard_status() {
    use std::os::unix::process::CommandExt;
    let mut cmd = command("exit");
    unsafe {
        cmd.pre_exec(|| {
            libc::signal(libc::SIGCHLD, libc::SIG_IGN);
            Ok(())
        });
    }
    Run::check(&mut cmd, true, |run| {
        assert_eq!(run.next(&run.out).as_deref(), Some("exit 37 forced=false"));
        run.release();
        assert_eq!(run.next(&run.out).as_deref(), Some("empty collected=0"));
    });
}
#[cfg(target_os = "linux")]
#[test]
fn collect_twenty_stopped_sessions_with_sixteen_descriptors() {
    use std::os::unix::process::CommandExt;
    let mut cmd = command("orphans");
    unsafe {
        cmd.pre_exec(|| {
            let limit = libc::rlimit {
                rlim_cur: 16,
                rlim_max: 16,
            };
            if libc::setrlimit(libc::RLIMIT_NOFILE, &limit) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    Run::check(&mut cmd, true, |run| {
        assert_eq!(run.next(&run.out).as_deref(), Some("exit 23 forced=false"));
        run.release();
        assert_eq!(run.next(&run.out).as_deref(), Some("empty collected=20"));
    });
}
#[cfg(windows)]
#[test]
fn job_reclaims_inherited_writer_after_root_exit() {
    Run::check(&mut command("orphan"), true, |run| {
        assert_eq!(run.next(&run.out).as_deref(), Some("exit 23 forced=false"));
        assert_eq!(run.next(&run.err).as_deref(), Some("held"));
        run.release();
        assert_eq!(run.next(&run.out).as_deref(), Some("empty active=0"));
    });
}
