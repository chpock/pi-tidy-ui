use crate::Event;
use std::{
    io,
    os::windows::{
        io::{AsRawHandle, OwnedHandle, RawHandle},
        process::ExitStatusExt,
    },
    process::{Command, ExitStatus},
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{WAIT_FAILED, WAIT_OBJECT_0, WAIT_TIMEOUT},
    System::Threading::{GetExitCodeProcess, INFINITE, WaitForMultipleObjects},
};

pub struct Watch(OwnedHandle);
impl Watch {
    pub fn wait(&self, cancel: Option<RawHandle>, deadline: Option<Instant>) -> io::Result<Event> {
        let handles = [self.0.as_raw_handle(), cancel.unwrap_or_default()];
        let timeout = deadline.map_or(INFINITE, |end| {
            end.saturating_duration_since(Instant::now())
                .as_nanos()
                .div_ceil(1_000_000)
                .min((INFINITE - 1) as u128) as u32
        });
        // The caller retains the cancellation event throughout the wait.
        match unsafe {
            WaitForMultipleObjects(
                if cancel.is_some() { 2 } else { 1 },
                handles.as_ptr(),
                0,
                timeout,
            )
        } {
            WAIT_OBJECT_0 => Ok(Event::Exit),
            n if n == WAIT_OBJECT_0 + 1 => Ok(Event::Dispose),
            WAIT_FAILED => Err(io::Error::last_os_error()),
            WAIT_TIMEOUT => Err(io::ErrorKind::TimedOut.into()),
            _ => Err(io::Error::other("unexpected process wait result")),
        }
    }
}

pub fn run(cmd: Command, budget: Duration) -> io::Result<()> {
    use crate::{cancel::Cancel, job::Job};
    use std::io::Write;
    let job = Job::new()?;
    let (wake, cancel) = Cancel::pair()?;
    let reader = std::thread::Builder::new().spawn(move || {
        let result = crate::owner_closed();
        wake.signal()?;
        result
    })?;
    let watch = Watch(job.spawn(&cmd)?);
    let forced = matches!(watch.wait(Some(cancel.raw()), None)?, Event::Dispose);
    if forced {
        let end = Instant::now() + budget;
        job.terminate(end)?;
        watch.wait(None, Some(end))?;
    }
    let mut code = 0;
    if unsafe { GetExitCodeProcess(watch.0.as_raw_handle(), &mut code) } == 0 {
        return Err(io::Error::last_os_error());
    }
    drop(watch);
    crate::report_exit(ExitStatus::from_raw(code), forced)?;
    let result = reader
        .join()
        .map_err(|_| io::Error::other("owner reader failed"))?;
    if !forced {
        job.terminate(Instant::now() + budget)?;
    }
    result?;
    writeln!(io::stdout(), "empty active=0")
}

pub fn controlled(cmd: Command, s: &mut crate::control::Session) -> io::Result<()> {
    let job = crate::job::Job::new()?;
    s.journal.job_armed();
    let watch = Watch(job.spawn_explicit(&cmd)?);
    let pid =
        unsafe { windows_sys::Win32::System::Threading::GetProcessId(watch.0.as_raw_handle()) };
    if pid == 0 {
        return Err(io::Error::last_os_error());
    }
    s.started(pid);
    let forced = matches!(watch.wait(Some(s.cancel.raw()), None)?, Event::Dispose);
    let cleanup = if forced {
        let end = s.closing(true);
        // Membership uncertainty must fail the exchange, but it cannot
        // invalidate the separately retained root handle. Even an exhausted
        // budget permits a zero-time check of that handle.
        let cleanup = job.terminate_recorded(end, false, &mut s.journal);
        if let Err(wait) = watch.wait(None, Some(end)) {
            return Err(cleanup.err().unwrap_or(wait));
        }
        cleanup
    } else {
        Ok(())
    };
    let mut code = 0;
    if unsafe { GetExitCodeProcess(watch.0.as_raw_handle(), &mut code) } == 0 {
        return Err(io::Error::last_os_error());
    }
    drop(watch);
    s.exit(ExitStatus::from_raw(code), forced);
    if !forced {
        s.cancel.wait()?;
        let end = s.closing(false);
        job.terminate_recorded(end, true, &mut s.journal)?;
    }
    cleanup
}
