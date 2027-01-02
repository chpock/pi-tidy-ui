mod cancel;
mod control;
#[cfg(windows)]
mod job;
mod journal;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod platform;
#[cfg(windows)]
#[path = "windows.rs"]
mod platform;

use std::{
    env,
    io::{self, Read, Write},
    process::{Command, ExitStatus, Stdio},
    time::Duration,
};
#[cfg(not(target_os = "linux"))]
enum Event {
    Exit,
    Dispose,
}

fn owner_closed() -> io::Result<()> {
    if io::stdin().read(&mut [0])? != 0 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(())
}
fn report_exit(status: ExitStatus, forced: bool) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        if let Some(signal) = status.signal() {
            return writeln!(io::stdout(), "signal {signal} forced={forced}");
        }
    }
    writeln!(
        io::stdout(),
        "exit {} forced={forced}",
        status.code().ok_or(io::ErrorKind::InvalidData)?
    )
}

#[cfg(target_os = "macos")]
fn direct(mut cmd: Command, budget: Duration) -> io::Result<()> {
    use std::thread;
    let (wake, cancel) = cancel::Cancel::pair()?;
    let reader = thread::Builder::new().spawn(move || {
        let result = owner_closed();
        wake.signal()?;
        result
    })?;
    let root = cmd.spawn()?;
    let (status, forced) = wait_direct(root, cancel.raw(), None, budget, &mut None)?;
    report_exit(status, forced)?;
    reader
        .join()
        .map_err(|_| io::Error::other("owner reader failed"))??;
    writeln!(io::stdout(), "root only")
}

#[cfg(target_os = "macos")]
fn wait_direct(
    mut root: std::process::Child,
    cancel: std::os::fd::RawFd,
    mut session: Option<&mut control::Session>,
    budget: Duration,
    rescued: &mut Option<(ExitStatus, bool)>,
) -> io::Result<(ExitStatus, bool)> {
    use std::{thread, time::Instant};
    let mut deadline = None;
    let status = (|| {
        let watch = match platform::Watch::new(&root) {
            Ok(watch) => watch,
            Err(e) if e.raw_os_error() == Some(libc::ESRCH) => {
                return root.try_wait()?.map(|s| (s, false)).ok_or(e);
            }
            Err(e) => return Err(e),
        };
        if let Some(status) = root.try_wait()? {
            return Ok((status, false));
        }
        match watch.wait(Some(cancel), None)? {
            Event::Exit => Ok((root.wait()?, false)),
            Event::Dispose => {
                if let Some(s) = root.try_wait()? {
                    return Ok((s, false));
                }
                let end = session
                    .as_deref_mut()
                    .map_or_else(|| Instant::now() + budget, |s| s.closing(true));
                deadline = Some(end);
                kill_direct(&mut root, session.as_deref_mut())?;
                watch.wait(None, Some(end))?;
                Ok((root.wait()?, true))
            }
        }
    })();
    let (status, forced) = match status {
        Ok(s) => s,
        Err(e) => {
            // On failure, collect via a separate waiter bounded by the original
            // deadline. Never reset the budget or retry a committed kill.
            let end = deadline.unwrap_or_else(|| Instant::now() + budget);
            let rescue = (|| -> io::Result<()> {
                if let Some(status) = root.try_wait()? {
                    *rescued = Some((status, deadline.is_some()));
                    return Ok(());
                }
                if deadline.is_none() {
                    kill_direct(&mut root, session)?;
                }
                let (tx, rx) = std::sync::mpsc::channel();
                thread::Builder::new().spawn(move || {
                    let _ = tx.send(root.wait());
                })?;
                let status = rx
                    .recv_timeout(end.saturating_duration_since(Instant::now()))
                    .map_err(io::Error::other)??;
                *rescued = Some((status, true));
                Ok(())
            })();
            return Err(match rescue {
                Ok(()) => e,
                Err(failure) => io::Error::other(format!("{e}; incomplete cleanup: {failure}")),
            });
        }
    };
    Ok((status, forced))
}
#[cfg(target_os = "macos")]
fn kill_direct(
    root: &mut std::process::Child,
    session: Option<&mut control::Session>,
) -> io::Result<()> {
    match session {
        Some(s) => s.journal.kill(None, false, || root.kill()),
        None => root.kill(),
    }
}
fn main() -> io::Result<()> {
    let mut args = env::args_os().skip(1);
    let executable = args.next().ok_or(io::ErrorKind::InvalidInput)?;
    if executable == "--control-v1" || executable == "--control-v2" {
        let version = if executable == "--control-v2" { 2 } else { 1 };
        // In control mode stderr is a private command reader, not a log sink.
        #[cfg(target_os = "linux")]
        let execute = {
            let signals = linux::Signals::block()?;
            move |cmd: Command, session: &mut control::Session| {
                linux::controlled(cmd, signals, session)
            }
        };
        #[cfg(not(target_os = "linux"))]
        let execute = platform::controlled;
        if !control::run(version, args, execute) {
            std::process::exit(1);
        }
        return Ok(());
    }
    if !std::path::Path::new(&executable).is_absolute() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let mut cmd = Command::new(executable);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::null());
    let budget = Duration::from_secs(2);
    #[cfg(target_os = "linux")]
    return linux::run(cmd, budget);
    #[cfg(windows)]
    return platform::run(cmd, budget);
    #[cfg(target_os = "macos")]
    direct(cmd, budget)
}
