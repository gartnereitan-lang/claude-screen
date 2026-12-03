# Claude Screen

claude.ai in a custom space-themed desktop shell (Windows, Electron), with your Chrome earning extensions loaded.

- `app/`: the live app code. Installed copies check this repo every 10 minutes and update themselves.
- `build_manifest.py`: run after changing anything in `app/` (bumps the version and file hashes), then commit and push.
- `boot/`: the bootstrap that ships inside the installer and does the updating. It doesn't update itself.
