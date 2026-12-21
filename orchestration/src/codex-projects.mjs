import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// Return only the selected project, never the rest of the user's configuration.
// Isolated Python supplies a real TOML parser without adding a runtime dependency.
const RESOLVE_PROJECT = String.raw`
import json, os, stat, sys, tomllib
try:
    flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0)
    with os.fdopen(os.open(sys.argv[1], flags), 'rb') as f:
        info = os.fstat(f.fileno())
        if not stat.S_ISREG(info.st_mode) or (hasattr(os, 'getuid') and (info.st_uid != os.getuid() or info.st_mode & 0o022)):
            raise ValueError('unsafe config')
        data = f.read(1048577)
    if len(data) > 1048576:
        raise ValueError('config too large')
    config = tomllib.loads(data.decode('utf-8'))
    projects = config.get('projects', {})
    if not isinstance(projects, dict):
        raise ValueError('invalid projects')
    cwd = os.path.realpath(sys.argv[2], strict=True)
    if not os.path.isdir(cwd):
        raise ValueError('cwd is not a directory')
    matches = {}
    for name, settings in projects.items():
        if not isinstance(name, str) or not os.path.isabs(name):
            continue
        try:
            root = os.path.realpath(name, strict=True)
            if not os.path.isdir(root) or os.path.commonpath([cwd, root]) != root:
                continue
        except (OSError, ValueError):
            continue
        trusted = isinstance(settings, dict) and settings.get('trust_level') == 'trusted'
        matches[root] = matches.get(root, True) and trusted
    root = max(matches, key=len, default=None)
    print(json.dumps(root if root is not None and matches[root] else None))
except Exception:
    print('null')
`;

/** Resolve cwd against the current Codex projects trust table; fail closed. */
export async function trustedCodexProject(cwd, { codexHome, pythonPath = 'python3', timeoutMs = 1500 } = {}) {
  try {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return null;
    const home = codexHome ?? (process.env.CODEX_HOME || path.join(os.homedir(), '.codex'));
    if (typeof home !== 'string' || !path.isAbsolute(home)) return null;
    const { stdout } = await execFileAsync(pythonPath, ['-I', '-c', RESOLVE_PROJECT, path.join(home, 'config.toml'), cwd], {
      timeout: timeoutMs, maxBuffer: 16 * 1024, killSignal: 'SIGKILL', shell: false, windowsHide: true,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
    });
    const result = JSON.parse(stdout);
    return typeof result === 'string' && path.isAbsolute(result) ? result : null;
  } catch {
    return null;
  }
}
