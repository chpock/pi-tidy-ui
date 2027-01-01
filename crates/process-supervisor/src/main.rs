#[cfg(not(target_os = "linux"))]
mod cancel;
#[cfg(windows)]
mod job;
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
    use std::{thread, time::Instant};
    let (wake, cancel) = cancel::Cancel::pair()?;
    let reader = thread::Builder::new().spawn(move || {
        let result = owner_closed();
        wake.signal()?;
        result
    })?;
    let mut root = cmd.spawn()?;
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
        match watch.wait(Some(cancel.raw()), None)? {
            Event::Exit => Ok((root.wait()?, false)),
            Event::Dispose => {
                if let Some(s) = root.try_wait()? {
                    return Ok((s, false));
                }
                let end = Instant::now() + budget;
                deadline = Some(end);
                root.kill()?;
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
                if root.try_wait()?.is_some() {
                    return Ok(());
                }
                if deadline.is_none() {
                    root.kill()?;
                }
                let (tx, rx) = std::sync::mpsc::channel();
                thread::Builder::new().spawn(move || {
                    let _ = tx.send(root.wait());
                })?;
                rx.recv_timeout(end.saturating_duration_since(Instant::now()))
                    .map_err(io::Error::other)??;
                Ok(())
            })();
            return Err(match rescue {
                Ok(()) => e,
                Err(failure) => io::Error::other(format!("{e}; incomplete cleanup: {failure}")),
            });
        }
    };
    report_exit(status, forced)?;
    reader
        .join()
        .map_err(|_| io::Error::other("owner reader failed"))??;
    writeln!(io::stdout(), "root only")
}
fn main() -> io::Result<()> {
    let mut args = env::args_os().skip(1);
    let executable = args.next().ok_or(io::ErrorKind::InvalidInput)?;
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
