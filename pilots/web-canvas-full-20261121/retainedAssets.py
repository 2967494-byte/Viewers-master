def retain_assets(previous, destination, releases_root):
    """Carry immutable hashed assets forward so an open old runtime can finish.

    Never replace the new index, config, worker or any other non-hashed file.
    No recursive deletes/moves. Existing files from the new build always win.
    """
    import re
    import shutil
    from pathlib import Path

    previous, destination, releases_root = map(lambda p: Path(p).resolve(),
                                              (previous, destination, releases_root))
    if not previous.is_relative_to(releases_root) or not destination.is_relative_to(releases_root):
        raise ValueError('Asset retention must stay inside the test releases')
    if previous == destination or not previous.is_dir() or not destination.is_dir():
        raise ValueError('Expected two different release directories')
    allowed = {'.js', '.css', '.wasm', '.woff', '.woff2', '.png', '.svg',
               '.jpg', '.jpeg', '.webp', '.map', '.gz', '.txt'}
    retained = []
    for source in previous.rglob('*'):
        if not source.is_file() or source.is_symlink():
            continue
        if source.suffix.lower() not in allowed or not re.search(r'[0-9a-f]{16,}', source.name):
            continue
        if not source.resolve().is_relative_to(previous):
            raise ValueError('Asset source escaped its release')
        relative = source.relative_to(previous)
        target = destination / relative
        if not target.parent.resolve().is_relative_to(destination):
            raise ValueError('Asset destination escaped its release')
        if target.exists():
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
        retained.append(str(relative))
    return retained
