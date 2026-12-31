# Walia

**A local-first IDE for working with coding agents.** Give Chief a task, follow each change in the editor and inspect the evidence before you merge.

[Website](https://walia.run) · [Documentation](https://walia.run/docs) · [GitHub Releases](https://github.com/MEdaHad/walia-releases/releases)

## Downloads

Choose your system. Each link downloads one installer.

| System | Download | Before installing |
| --- | --- | --- |
| Windows 0.5.1 | [Windows Setup (.exe)](https://github.com/MEdaHad/walia-releases/releases/download/v0.5.1/Walia-0.5.1-x64-setup.exe) | Windows 10 or 11, x64. Unsigned. |
| macOS 0.7.0 preview | [Mac installer (.pkg)](https://github.com/MEdaHad/walia-releases/releases/download/v0.7.0/Walia-0.7.0-macOS-universal.pkg) | macOS 12 or later. Unsigned and not notarized. Tested on Apple silicon only. |
| Ubuntu 0.6.0 preview | [Ubuntu package (.deb)](https://github.com/MEdaHad/walia-releases/releases/download/v0.6.0/Walia_0.6.0_amd64.deb) | Ubuntu 26.04, amd64, Wayland. Unsigned. Install manually and check dictated text for missing words. |

[Checksums and installation instructions](https://walia.run/downloads) · [Release notes](https://walia.run/changelog)

![Walia’s Chief view showing a plan in progress](https://walia.run/media/screenshots/windows/chief-plan-running-light.webp)

## From a bug report to a pull request

Imagine a checkout form that submits twice. Select the button in Walia’s browser and send the problem to Chief.

| In the workspace | What you can do |
| --- | --- |
| **Chief** | Review the plan and assign work to coding agents. Use separate Git worktrees to keep parallel edits apart. |
| **Lens** | Trace the checkout handler through the codebase before changing it. |
| **Browser and editor** | Inspect the page beside the code, then review the exact lines that changed. |
| **Verification** | Approve checks and a correction limit. Follow failed tests, retries and independent review. See which checks never ran. |
| **GitHub** | Inspect the diff and pull request, then decide what to merge. |

Walia works with the agents you install and sign in to, including Claude Code and Codex CLI. Their usage limits and costs still apply.

## Installation

Quit Walia and back up your workspace before upgrading. Use the same installer type as your previous installation.

- **Windows 10 or 11, x64** — Open the Setup EXE, choose **Install**, then **Launch Walia**. The MSI installs for all users and requires administrator access. For portable use, extract the ZIP and open `Start Walia.cmd`. Windows may warn about or block the unsigned installer. Keep system protections enabled.
- **macOS** — Open the PKG and follow the Installer steps. Start Walia from Applications. macOS may block the installer or first launch. Check the SHA-256 and source first. Keep system protections enabled. The universal build includes Intel code, which has not been run on an Intel Mac.
- **Ubuntu** — In the download folder, compare `sha256sum Walia_0.6.0_amd64.deb` with the [published checksum](https://github.com/MEdaHad/walia-releases/releases/tag/v0.6.0). If they match, run `sudo apt install ./Walia_0.6.0_amd64.deb` and open Walia from Applications. Ubuntu updates are manual. Review the preview limits before using dictation.

Windows and Mac check for updates automatically. The additional files on GitHub support updates, verification and documentation. You only need the installer for your system.

Questions? [contact@walia.run](mailto:contact@walia.run)
