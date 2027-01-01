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
    let mut end = None;
    if forced {
        end = Some(Instant::now() + budget);
        job.terminate()?;
        watch.wait(None, end)?;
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
    let deadline = match end {
        Some(deadline) => deadline,
        None => {
            let deadline = Instant::now() + budget;
            job.terminate()?;
            deadline
        }
    };
    job.empty(deadline)?;
    result?;
    writeln!(io::stdout(), "empty active=0")
}
