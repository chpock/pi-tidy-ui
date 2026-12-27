use std::env;
use std::path::PathBuf;
use std::process::ExitCode;

fn main() -> ExitCode {
    let mut args = env::args_os().skip(1);
    let command = args.next();
    let paths: Vec<_> = args.map(PathBuf::from).collect();
    let result = match (command.as_deref().and_then(|arg| arg.to_str()), paths.as_slice()) {
        // Only cli.mjs supplies verified, offline checkout records on stdin.
        (Some("draft"), [root, out]) => occipital_grammars::maintain(root, out, Some(std::io::stdin().lock()), None),
        (Some("reproduce"), [root, out] | [root, out, _]) => occipital_grammars::maintain(root, out, None::<std::io::Empty>, paths.get(2).map(PathBuf::as_path)),
        _ => Err("usage: grammar-maintain reproduce ROOT OUT [ACTUAL]; for a checkout draft use node crates/occipital/grammars/cli.mjs draft OUT".into()),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("grammar maintenance: {error}");
            ExitCode::FAILURE
        }
    }
}
