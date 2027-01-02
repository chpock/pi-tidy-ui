//! Compare owner EOF with abrupt supervisor death. The witness owns neither
//! the target's process group nor its Job. It never signals a reported PID.
use super::{Run, command};
use std::{
    fs::{File, OpenOptions, TryLockError},
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Command, Stdio},
    time::Duration,
};

struct Witness(PathBuf);
impl Drop for Witness {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn open(path: PathBuf) -> File {
    OpenOptions::new()
        .read(true)
        .write(true)
        .open(path)
        .unwrap()
}

pub(super) fn fixture(role: &str) -> ! {
    // A failed startup can strand an intermediate process reading a pipe.
    // Its emergency exit code cannot satisfy the required status of 23.
    if role != "leaf" {
        std::thread::spawn(|| {
            let (_sender, receiver) = std::sync::mpsc::channel::<()>();
            let _ = receiver.recv_timeout(Duration::from_secs(12));
            std::process::exit(90);
        });
    }
    let dir = PathBuf::from(std::env::var_os("WITNESS_DIR").unwrap());
    match role {
        "leaf" => {
            #[cfg(unix)]
            assert_eq!(unsafe { libc::setsid() }, std::process::id() as i32);
            // No timer may end the observed process. The test alone holds
            // this lock; the OS releases it even if the test itself dies.
            let rescue = open(dir.join("rescue"));
            let lock = open(dir.join("resource"));
            lock.lock().unwrap();
            eprintln!("locked {}", std::process::id());
            // stdout is a private startup acknowledgement to the parent.
            std::io::stdout().write_all(b"ready\n").unwrap();
            rescue.lock().unwrap();
            eprintln!("rescued");
        }
        "parent" => {
            let mut leaf = Command::new(std::env::current_exe().unwrap())
                .args(["--ignored", "--exact", "payload", "--nocapture"])
                .env("SUPERVISOR_FIXTURE", "leaf")
                .stdout(Stdio::piped())
                .spawn()
                .unwrap();
            let mut output = BufReader::new(leaf.stdout.take().unwrap());
            let mut line = String::new();
            loop {
                line.clear();
                assert_ne!(output.read_line(&mut line).unwrap(), 0);
                if line.ends_with("ready\n") {
                    break;
                }
            }
            // Intentionally transfer the live descendant to the OS reaper.
            drop(leaf);
        }
        #[cfg(target_os = "linux")]
        "nested" => {
            let mut inner = command("parent").stderr(Stdio::inherit()).spawn().unwrap();
            let mut line = String::new();
            BufReader::new(inner.stdout.take().unwrap())
                .read_line(&mut line)
                .unwrap();
            assert_eq!(line, "exit 23 forced=false\n");
            inner.kill().unwrap();
            use std::os::unix::process::ExitStatusExt;
            assert_eq!(inner.wait().unwrap().signal(), Some(libc::SIGKILL));
        }
        _ => panic!("invalid witness role"),
    }
    std::process::exit(23);
}

#[cfg(windows)]
fn observe(pid: u32) -> impl FnOnce() {
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use windows_sys::Win32::{
        Foundation::{WAIT_OBJECT_0, WAIT_TIMEOUT},
        System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject},
    };
    let raw = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, pid) };
    assert!(!raw.is_null());
    let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
    assert_eq!(unsafe { WaitForSingleObject(raw, 0) }, WAIT_TIMEOUT);
    move || {
        assert_eq!(
            unsafe { WaitForSingleObject(handle.as_raw_handle(), 4000) },
            WAIT_OBJECT_0
        )
    }
}

#[cfg(target_os = "linux")]
fn observe(pid: u32) -> impl FnOnce() {
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0u32) };
    assert!(fd >= 0);
    let handle = unsafe { OwnedFd::from_raw_fd(fd as i32) };
    move || {
        let mut item = libc::pollfd {
            fd: handle.as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        };
        assert_eq!(unsafe { libc::poll(&mut item, 1, 4000) }, 1);
        assert_ne!(item.revents & libc::POLLIN, 0);
    }
}

#[cfg(target_os = "macos")]
fn observe(pid: u32) -> impl FnOnce() {
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    let raw = unsafe { libc::kqueue() };
    assert!(raw >= 0);
    let queue = unsafe { OwnedFd::from_raw_fd(raw) };
    let mut change = libc::kevent {
        ident: pid as usize,
        filter: libc::EVFILT_PROC,
        flags: libc::EV_ADD | libc::EV_ONESHOT,
        fflags: libc::NOTE_EXIT,
        data: 0,
        udata: std::ptr::null_mut(),
    };
    let add = |change: &libc::kevent| unsafe {
        libc::kevent(raw, change, 1, std::ptr::null_mut(), 0, std::ptr::null())
    };
    // XNU event.h defines the deprecated NOTE_TRACK as 1. Contrast
    // unsupported recursion with a working exit subscription on the same PID.
    change.fflags |= 1;
    assert_eq!(add(&change), -1);
    assert_eq!(
        std::io::Error::last_os_error().raw_os_error(),
        Some(libc::ENOTSUP)
    );
    change.fflags = libc::NOTE_EXIT;
    assert_eq!(add(&change), 0);
    move || {
        let limit = libc::timespec {
            tv_sec: 4,
            tv_nsec: 0,
        };
        assert_eq!(
            unsafe {
                libc::kevent(
                    queue.as_raw_fd(),
                    std::ptr::null(),
                    0,
                    &mut change,
                    1,
                    &limit,
                )
            },
            1
        );
        let ident = change.ident;
        assert_eq!(ident, pid as usize);
        assert_eq!(change.flags & libc::EV_ERROR, 0);
        assert_ne!(change.fflags & libc::NOTE_EXIT, 0);
    }
}

fn exercise(case: &'static str, role: &str, kill: bool, survives: bool) {
    let path = std::env::temp_dir().join(format!("supervisor-{}-{case}", std::process::id()));
    std::fs::create_dir(&path).unwrap();
    let dir = Witness(path);
    let resource = File::create_new(dir.0.join("resource")).unwrap();
    let rescue = File::create_new(dir.0.join("rescue")).unwrap();
    rescue.lock().unwrap();
    Run::check(
        command(role).env("WITNESS_DIR", &dir.0),
        !kill,
        move |run| {
            let line = run.next(&run.err).unwrap();
            let pid = line.strip_prefix("locked ").unwrap().parse().unwrap();
            assert_eq!(run.next(&run.out).as_deref(), Some("exit 23 forced=false"));
            let exited = observe(pid);
            assert!(matches!(resource.try_lock(), Err(TryLockError::WouldBlock)));
            if kill {
                run.child.lock().unwrap().kill().unwrap();
            } else {
                run.release();
                let result = run.next(&run.out).unwrap();
                #[cfg(target_os = "macos")]
                assert_eq!(result, "root only");
                #[cfg(target_os = "linux")]
                assert_eq!(result, "empty collected=1");
                #[cfg(windows)]
                assert_eq!(result, "empty active=0");
            }
            run.wait_exit();
            if survives {
                // Neither a deadline nor an inherited pipe constitutes liveness:
                // require a new response after the helper is known to have exited.
                assert!(matches!(resource.try_lock(), Err(TryLockError::WouldBlock)));
                rescue.unlock().unwrap();
                assert_eq!(run.next(&run.err).as_deref(), Some("rescued"));
            }
            exited();
            resource.try_lock().unwrap();
            drop(rescue);
        },
    );
}

#[test]
fn detached_after_owner_eof() {
    exercise("eof", "parent", false, cfg!(target_os = "macos"));
}
#[test]
fn detached_after_last_supervisor_death() {
    exercise("kill", "parent", true, cfg!(unix));
}
#[cfg(target_os = "linux")]
#[test]
fn outer_subreaper_collects_after_inner_supervisor_death() {
    exercise("nested", "nested", false, false);
}
