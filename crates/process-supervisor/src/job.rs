//! Attach the root at creation, before it can spawn or run user code. The
//! supervisor stays outside its unnamed Job and owns its only control handle.
use std::{
    ffi::OsStr,
    fs::File,
    io,
    os::windows::{
        ffi::OsStrExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle},
    },
    process::Command,
    ptr::{null, null_mut},
    time::Instant,
};
use windows_sys::Win32::{
    Foundation::*,
    System::{IO::*, JobObjects::*, Threading::*},
};

fn check(ok: i32) -> io::Result<()> {
    if ok == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}
// SAFETY: called only for newly acquired kernel handles (never pseudo-handles).
unsafe fn own(raw: RawHandle) -> io::Result<OwnedHandle> {
    if raw.is_null() || raw == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { OwnedHandle::from_raw_handle(raw) })
}
fn inherit(source: &impl AsRawHandle) -> io::Result<OwnedHandle> {
    let mut raw = null_mut();
    unsafe {
        let this = GetCurrentProcess();
        check(DuplicateHandle(
            this,
            source.as_raw_handle(),
            this,
            &mut raw,
            0,
            1,
            DUPLICATE_SAME_ACCESS,
        ))?;
        own(raw)
    }
}

// The list borrows the job and stdio handle arrays until CreateProcessW returns.
struct Attributes(Vec<usize>);
impl Drop for Attributes {
    fn drop(&mut self) {
        unsafe { DeleteProcThreadAttributeList(self.0.as_mut_ptr().cast()) };
    }
}
impl Attributes {
    fn new() -> io::Result<Self> {
        let mut bytes = 0;
        unsafe {
            InitializeProcThreadAttributeList(null_mut(), 2, 0, &mut bytes);
            if bytes == 0 {
                return Err(io::Error::last_os_error());
            }
            let mut storage = vec![0usize; bytes.div_ceil(size_of::<usize>())];
            check(InitializeProcThreadAttributeList(
                storage.as_mut_ptr().cast(),
                2,
                0,
                &mut bytes,
            ))?;
            Ok(Self(storage))
        }
    }
    fn add(&mut self, key: u32, values: &[RawHandle]) -> io::Result<()> {
        unsafe {
            check(UpdateProcThreadAttribute(
                self.0.as_mut_ptr().cast(),
                0,
                key as usize,
                values.as_ptr().cast(),
                size_of_val(values),
                null_mut(),
                null_mut(),
            ))
        }
    }
}

// Only native executables using standard Windows argv parsing. No cmd.exe
// expansion. Double backslashes before a quote (including the closing one).
fn argument(line: &mut Vec<u16>, arg: &OsStr) {
    let slash = u16::from(b'\\');
    let quote = u16::from(b'"');
    line.extend([u16::from(b' '), quote]);
    let mut slashes = 0;
    for unit in arg.encode_wide() {
        if unit == slash {
            slashes += 1;
            continue;
        }
        let count = if unit == quote {
            slashes * 2 + 1
        } else {
            slashes
        };
        line.extend(std::iter::repeat_n(slash, count));
        line.push(unit);
        slashes = 0;
    }
    line.extend(std::iter::repeat_n(slash, slashes * 2));
    line.push(quote);
}

pub struct Job {
    handle: OwnedHandle,
    port: OwnedHandle,
}
impl Job {
    pub fn new() -> io::Result<Self> {
        // Both handles are non-inheritable. No breakaway flags are enabled.
        unsafe {
            let handle = own(CreateJobObjectW(null(), null()))?;
            let port = own(CreateIoCompletionPort(
                INVALID_HANDLE_VALUE,
                null_mut(),
                0,
                1,
            ))?;
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            check(SetInformationJobObject(
                handle.as_raw_handle(),
                JobObjectExtendedLimitInformation,
                (&raw const limits).cast(),
                size_of_val(&limits) as u32,
            ))?;
            let association = JOBOBJECT_ASSOCIATE_COMPLETION_PORT {
                CompletionKey: null_mut(),
                CompletionPort: port.as_raw_handle(),
            };
            check(SetInformationJobObject(
                handle.as_raw_handle(),
                JobObjectAssociateCompletionPortInformation,
                (&raw const association).cast(),
                size_of_val(&association) as u32,
            ))?;
            Ok(Self { handle, port })
        }
    }
    pub fn spawn(&self, cmd: &Command) -> io::Result<OwnedHandle> {
        let path = std::path::Path::new(cmd.get_program());
        if !path
            .extension()
            .is_some_and(|x| x.eq_ignore_ascii_case("exe"))
        {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let mut program: Vec<_> = cmd.get_program().encode_wide().collect();
        let quote = u16::from(b'"');
        if program.contains(&quote) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let mut line = vec![quote];
        line.extend_from_slice(&program);
        line.push(quote);
        for arg in cmd.get_args() {
            argument(&mut line, arg);
        }
        if line.contains(&0) || line.len() >= 32767 {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        program.push(0);
        line.push(0);
        let input = inherit(&File::open("NUL")?)?;
        let output = inherit(&File::create("NUL")?)?;
        let err = inherit(&io::stderr())?;
        let streams = [
            input.as_raw_handle(),
            output.as_raw_handle(),
            err.as_raw_handle(),
        ];
        let jobs = [self.handle.as_raw_handle()];
        let mut attrs = Attributes::new()?;
        attrs.add(PROC_THREAD_ATTRIBUTE_JOB_LIST, &jobs)?;
        attrs.add(PROC_THREAD_ATTRIBUTE_HANDLE_LIST, &streams)?;
        let mut si = STARTUPINFOEXW::default();
        si.StartupInfo.cb = size_of_val(&si) as u32;
        si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        si.StartupInfo.hStdInput = streams[0];
        si.StartupInfo.hStdOutput = streams[1];
        si.StartupInfo.hStdError = streams[2];
        si.lpAttributeList = attrs.0.as_mut_ptr().cast();
        let mut pi = PROCESS_INFORMATION::default();
        // Only the three listed duplicates may cross the launch. The supervisor
        // was started with the target's working directory and sanitized environment.
        unsafe {
            check(CreateProcessW(
                program.as_ptr(),
                line.as_mut_ptr(),
                null(),
                null(),
                1,
                EXTENDED_STARTUPINFO_PRESENT,
                null(),
                null(),
                &si.StartupInfo,
                &mut pi,
            ))?;
            drop(own(pi.hThread)?);
            own(pi.hProcess)
        }
    }
    fn accounting(&self) -> io::Result<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION> {
        let mut accounting = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
        unsafe {
            check(QueryInformationJobObject(
                self.handle.as_raw_handle(),
                JobObjectBasicAccountingInformation,
                (&raw mut accounting).cast(),
                size_of_val(&accounting) as u32,
                null_mut(),
            ))?;
        }
        Ok(accounting)
    }

    fn members(&self, end: Instant) -> io::Result<Vec<OwnedHandle>> {
        // The variable-length ID list starts after two DWORDs. Allocate in
        // pointer-sized units so the header and the trailing IDs are aligned.
        const FIRST: usize = std::mem::offset_of!(JOBOBJECT_BASIC_PROCESS_ID_LIST, ProcessIdList)
            / size_of::<usize>();
        let mut storage = vec![0usize; FIRST + 16];
        let ids = loop {
            remaining(end)?;
            let size = u32::try_from(size_of_val(storage.as_slice())).map_err(io::Error::other)?;
            let result = unsafe {
                check(QueryInformationJobObject(
                    self.handle.as_raw_handle(),
                    JobObjectBasicProcessIdList,
                    storage.as_mut_ptr().cast(),
                    size,
                    null_mut(),
                ))
            };
            if let Err(error) = result {
                if error.raw_os_error() != Some(ERROR_MORE_DATA as i32) {
                    return Err(error);
                }
            } else {
                // QueryInformationJobObject initialized the header. Keep the
                // variable tail indexed through the original allocation.
                let header =
                    unsafe { &*storage.as_ptr().cast::<JOBOBJECT_BASIC_PROCESS_ID_LIST>() };
                let count = header.NumberOfProcessIdsInList as usize;
                if count == header.NumberOfAssignedProcesses as usize {
                    break storage
                        .get(FIRST..FIRST + count)
                        .ok_or(io::ErrorKind::InvalidData)?;
                }
            }
            storage
                .try_reserve_exact(storage.len())
                .map_err(io::Error::other)?;
            storage.resize(storage.len() * 2, 0);
        };
        let mut members = Vec::with_capacity(ids.len());
        for &id in ids {
            remaining(end)?;
            let pid = u32::try_from(id).map_err(io::Error::other)?;
            // The PID alone is not authority. Verify membership after opening
            // the lifetime handle, and never target a PID for termination.
            let member = unsafe {
                own(OpenProcess(
                    PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION,
                    0,
                    pid,
                ))
            }?;
            let mut belongs = 0;
            unsafe {
                check(IsProcessInJob(
                    member.as_raw_handle(),
                    self.handle.as_raw_handle(),
                    &mut belongs,
                ))?;
            }
            if belongs == 0 {
                return Err(io::Error::other("lost Job member identity"));
            }
            members.push(member);
        }
        Ok(members)
    }

    pub fn terminate(&self, end: Instant) -> io::Result<()> {
        // TerminateJobObject initiates asynchronous termination. Accounting
        // can reach zero while a process handle still returns WAIT_TIMEOUT.
        let captured = self
            .accounting()
            .and_then(|a| self.members(end).map(|members| (a, members)));
        // Even incomplete observation must not prevent emergency termination.
        unsafe {
            check(TerminateJobObject(self.handle.as_raw_handle(), 1))?;
        }
        let (before, members) = captured?;
        if members.len() != before.ActiveProcesses as usize {
            return Err(io::Error::other("incomplete Job membership at disposal"));
        }
        for member in members {
            match unsafe { WaitForSingleObject(member.as_raw_handle(), remaining(end)?) } {
                WAIT_OBJECT_0 => (),
                WAIT_TIMEOUT => return Err(io::ErrorKind::TimedOut.into()),
                WAIT_FAILED => return Err(io::Error::last_os_error()),
                _ => return Err(io::Error::other("unexpected Job member wait result")),
            }
        }
        loop {
            let accounting = self.accounting()?;
            if accounting.TotalProcesses != before.TotalProcesses {
                return Err(io::Error::other("new Job member during disposal"));
            }
            if Instant::now() >= end {
                return Err(io::ErrorKind::TimedOut.into());
            }
            if accounting.ActiveProcesses == 0 {
                return Ok(());
            }
            // A completion packet only prompts reconciliation. Lost notifications
            // can fail the deadline, never manufacture an empty scope.
            let mut message = 0;
            let mut key = 0;
            let mut value = null_mut();
            let remaining = remaining(end)?;
            unsafe {
                check(GetQueuedCompletionStatus(
                    self.port.as_raw_handle(),
                    &mut message,
                    &mut key,
                    &mut value,
                    remaining,
                ))?;
            }
        }
    }
}

fn remaining(end: Instant) -> io::Result<u32> {
    let left = end.saturating_duration_since(Instant::now());
    if left.is_zero() {
        return Err(io::ErrorKind::TimedOut.into());
    }
    Ok(left
        .as_nanos()
        .div_ceil(1_000_000)
        .min((INFINITE - 1) as u128) as u32)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn fixture(name: &str) -> Command {
        let mut cmd = Command::new(std::env::current_exe().unwrap());
        cmd.args(["--ignored", "--exact", name]);
        cmd
    }
    #[test]
    #[ignore = "job root fixture"]
    fn parent() {
        let child = fixture("job::tests::descendant").spawn().unwrap();
        // Windows preserves all 32 exit-code bits. Export only the PID for
        // independent observation, not as authority to terminate a process.
        std::process::exit(child.id() as i32);
    }
    #[test]
    #[ignore = "job member fixture"]
    fn descendant() {
        let (_tx, rx) = std::sync::mpsc::channel::<()>();
        let _ = rx.recv_timeout(Duration::from_secs(12));
    }
    #[test]
    fn empty_requires_descendant_exit_before_last_job_handle_closes() {
        let job = Job::new().unwrap();
        let root = job.spawn(&fixture("job::tests::parent")).unwrap();
        let mut pid = 0;
        let member = unsafe {
            assert_eq!(
                WaitForSingleObject(root.as_raw_handle(), 4000),
                WAIT_OBJECT_0
            );
            check(GetExitCodeProcess(root.as_raw_handle(), &mut pid)).unwrap();
            let member = own(OpenProcess(
                PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION,
                0,
                pid,
            ))
            .unwrap();
            let mut belongs = 0;
            check(IsProcessInJob(
                member.as_raw_handle(),
                job.handle.as_raw_handle(),
                &mut belongs,
            ))
            .unwrap();
            assert_ne!(belongs, 0);
            assert_eq!(WaitForSingleObject(member.as_raw_handle(), 0), WAIT_TIMEOUT);
            member
        };
        drop(root);
        job.terminate(Instant::now() + Duration::from_secs(2))
            .unwrap();
        assert_eq!(
            unsafe { WaitForSingleObject(member.as_raw_handle(), 0) },
            WAIT_OBJECT_0
        );
        drop(job);
    }
}
