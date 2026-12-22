## Desktop app

| System | Download |
|---|---|
| Windows 10 / 11 | the `-setup.exe` (or the `.msi`) |
| Debian 12+, Ubuntu 22.04+ | the `.deb` |
| Fedora and other RPM systems | the `.rpm` |
| Other Linux | the `.AppImage`: make it executable, then run it |

All for 64-bit Intel/AMD. The installers aren't code-signed, so Windows SmartScreen may warn you: choose **More info → Run anyway**. `SHA256SUMS` has the checksums.

## Server

To use hnotes from several devices, run it as a server with Docker or Podman: see the [install guide](https://github.com/agentnoise/hNotes/blob/master/documentation/install_server.md).
