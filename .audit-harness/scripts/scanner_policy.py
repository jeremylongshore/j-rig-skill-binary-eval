"""Bounded, conservative scanner policy evidence; never selects new rules."""
import hashlib
import json
import os
from pathlib import Path
import stat

try:
    import tomllib
except ImportError:  # Python without a TOML parser cannot bind extension closure.
    tomllib = None

LIMIT = 1024 * 1024


def digest(value):
    return "sha256:" + hashlib.sha256(value).hexdigest()


def capture_policy(tool, repo, executable, environment):
    """Return only hashes/codes, including unresolved inputs and absence witnesses.

    File closure is bounded to 256 files / 4 MiB; no policy/source bytes or paths
    escape this function. This is an observed dependency binding, not a sandbox.
    """
    repo = Path(repo).absolute()
    entries = []
    reasons = set()
    used = 0

    def record(kind, label, payload):
        entries.append({"kind": kind, "selector_hash": digest(os.fsencode(label)),
                        "bytes_hash": digest(payload)})

    def read(path, kind="file", optional=False):
        nonlocal used
        path = Path(path).absolute()
        if len(entries) >= 256:
            reasons.add("dependency-limit")
            return None
        try:
            fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
                         | getattr(os, "O_NONBLOCK", 0))
            with os.fdopen(fd, "rb") as stream:
                before = os.fstat(stream.fileno())
                named = path.lstat()
                if (not stat.S_ISREG(before.st_mode) or not stat.S_ISREG(named.st_mode)
                        or (before.st_dev, before.st_ino) != (named.st_dev, named.st_ino)):
                    raise ValueError
                if before.st_size > LIMIT or used + before.st_size > 4 * LIMIT:
                    reasons.add("dependency-limit")
                    return None
                data = stream.read(LIMIT + 1)
                after = os.fstat(stream.fileno())
                final = path.lstat()
                def witness(s):
                    return (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
                if len(data) > LIMIT or witness(before) != witness(after) or witness(after) != witness(final):
                    raise ValueError
                used += len(data)
                record(kind, str(path), data)
                return data
        except FileNotFoundError:
            record("absent", str(path), b"")
            if not optional:
                reasons.add("missing-dependency")
        except (OSError, ValueError):
            reasons.add("unsafe-dependency")
        return None

    # Executables can exceed the configuration budget. Bind their complete bytes
    # separately with a 128 MiB cap, without executing a second policy probe.
    try:
        path = Path(executable).resolve(strict=True)
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
                     | getattr(os, "O_NONBLOCK", 0))
        with os.fdopen(fd, "rb") as stream:
            before = os.fstat(stream.fileno())
            if not stat.S_ISREG(before.st_mode) or before.st_size > 128 * LIMIT:
                raise ValueError
            data = stream.read(128 * LIMIT + 1)
            after = os.fstat(stream.fileno())
            named = path.lstat()
            def identity(s):
                return (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
            if (len(data) > 128 * LIMIT or identity(before) != identity(after)
                    or identity(after) != identity(named)):
                raise ValueError
        record("executable", str(path), data)
    except (OSError, ValueError, TypeError):
        reasons.add("executable-unbound")
    # Bind inherited environment as a whole, not an incomplete guessed allowlist.
    # Public evidence contains one digest, never names/values (including tokens).
    record("environment", "inherited", json.dumps(environment, sort_keys=True,
                                                  ensure_ascii=True).encode())

    def gitleaks_config(data, depth=0):
        if data is None:
            return
        if tomllib is None:
            reasons.add("toml-parser-unavailable")
            return
        try:
            parsed = tomllib.loads(data.decode("utf-8"))
            # Viper can normalize key case/delimiters differently from tomllib.
            # Refuse alternate extension spellings rather than miss a file.
            if any((key.lower() == "extend" and key != "extend")
                   or key.lower().startswith("extend.") for key in parsed):
                raise ValueError
            extend = parsed.get("extend", {})
            if not isinstance(extend, dict):
                raise ValueError
            if any(key.lower() in ("path", "usedefault") and key not in ("path", "useDefault")
                   for key in extend):
                raise ValueError
            if extend.get("path"):
                if depth >= 2 or not isinstance(extend["path"], str) or extend.get("useDefault"):
                    raise ValueError
                gitleaks_config(read(repo / extend["path"]), depth + 1)
            if "useDefault" in extend and not isinstance(extend["useDefault"], bool):
                raise ValueError
        except (ValueError, UnicodeError, RecursionError):
            reasons.add("unsupported-config")

    def walk(root):
        """Iterative, entry-capped walk; unreadable subtrees are not empty."""
        pending = [Path(root)]
        count = 0
        while pending:
            current = pending.pop()
            dirs, files = [], []
            try:
                with os.scandir(current) as children:
                    for child in children:
                        count += 1
                        if count > 10000:
                            reasons.add("dependency-limit")
                            return
                        if child.is_symlink():
                            reasons.add("symlink-targeting-unresolved")
                            continue
                        (dirs if child.is_dir(follow_symlinks=False) else files).append(child.name)
            except OSError:
                reasons.add("unreadable-directory")
                continue
            dirs.sort()
            files.sort()
            yield str(current), dirs, files
            pending.extend(current / name for name in reversed(dirs))

    if tool == "gitleaks":
        if environment.get("GITLEAKS_CONFIG"):
            selector = "env-path"
            data = read(repo / environment["GITLEAKS_CONFIG"])
        elif environment.get("GITLEAKS_CONFIG_TOML"):
            selector = "env-toml"
            data = environment["GITLEAKS_CONFIG_TOML"].encode("utf-8", errors="surrogateescape")
            if len(data) > LIMIT:
                reasons.add("dependency-limit")
                data = None
            else:
                record("inline-config", selector, data)
        else:
            selector = "target-or-builtin"
            data = read(repo / ".gitleaks.toml", optional=True)
        gitleaks_config(data)
        read(repo / ".gitleaksignore", optional=True)
    elif tool == "semgrep":
        selector = "env-rules" if environment.get("SEMGREP_RULES") else "unspecified"
        # cwd follows directory aliases, while lexical parents can hide a real
        # Git root. This subset does not bind aliased subject ancestry.
        try:
            if repo.resolve(strict=True) != repo:
                reasons.add("subject-alias-unresolved")
        except (OSError, RuntimeError):
            reasons.add("subject-path-unresolved")
        if any(key.startswith("GIT_") or (key.startswith("SEMGREP_") and key != "SEMGREP_RULES")
               for key in environment):
            reasons.add("environment-targeting-unresolved")
        if any(os.path.lexists(parent / ".git") for parent in (repo, *repo.parents)):
            reasons.add("git-targeting-unresolved")
        value = environment.get("SEMGREP_RULES", "")
        candidate = repo / value
        # Do not reinterpret registry IDs, auto, URLs or unspecified defaults as
        # local policy. Selection semantics vary between Semgrep releases.
        if not (Path(value).is_absolute() or value.startswith(("./", "../"))):
            reasons.add("rules-selection-unresolved")
        elif candidate.is_file():
            read(candidate, "rules")
        elif candidate.is_dir() and not candidate.is_symlink():
            for root, _dirs, files in walk(candidate):
                for name in files:
                    if name.endswith((".yaml", ".yml")):
                        read(Path(root) / name, "rules")
            if not any(e["kind"] == "rules" for e in entries):
                reasons.add("empty-rules-directory")
        else:
            read(candidate, "rules")
        # Git/global targeting and nested/include ignore grammars need a
        # version-specific resolver. Do not claim hashing a root file solves it.
        for root, dirs, files in walk(repo):
            if ".git" in dirs or ".git" in files:
                reasons.add("git-targeting-unresolved")
            dirs[:] = [d for d in dirs if d != ".git"]
            for name in (".semgrepignore", ".gitignore"):
                if name in files:
                    data = read(Path(root) / name, "ignore")
                    if root != str(repo) or (data and b":include" in data):
                        reasons.add("complex-ignore-unresolved")
        if read(repo / ".semgrepignore", optional=True) is None:
            reasons.add("default-ignore-unresolved")
        read(repo / ".gitignore", optional=True)
    else:
        selector = "not-covered"
        reasons.add("adapter-not-covered")
    return {"schema": "scanner-policy-binding/v1", "status": "unresolved" if reasons else "resolved",
            "selector": selector, "reasons": sorted(reasons),
            "sources": sorted(entries, key=lambda e: (e["kind"], e["selector_hash"], e["bytes_hash"]))}
