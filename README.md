# Walia

**A local-first IDE for working with coding agents.** Give Chief a task, follow each change in the editor and inspect the evidence before you merge.

[Website](https://walia.run) · [Documentation](https://walia.run/docs) · [GitHub Releases](https://github.com/MEdaHad/walia-releases/releases)

## Downloads

| Platform | Availability |
| --- | --- |
| Windows 0.5.1 | [Check Windows downloads](https://walia.run/downloads) · Setup (recommended), MSI or portable ZIP |
| macOS 0.7.0 (preview) | [Download the Mac preview](https://github.com/MEdaHad/walia-releases/releases/tag/v0.7.0) · one ZIP for macOS 12 or later. Not notarized by Apple, and never run on an Intel Mac |
| Linux | Coming soon |

**[Open GitHub Releases](https://github.com/MEdaHad/walia-releases/releases)** and look under **Assets**. If a file is missing, it hasn’t been published yet. Before opening a file, compare its SHA-256 with the value in the notes of the same release. Walia 0.5.1 and later for Windows checks for updates by itself and installs one only when you choose to. From an earlier version, install 0.5.1 manually once.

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
- **Linux** — For Ubuntu 26.04 LTS on amd64 with Wayland, download the DEB and its checksum file together. Run `sha256sum --check SHA256SUMS` in that folder, then `sudo apt install ./Walia_X.Y.Z_amd64.deb` with the actual filename. Open Walia from Applications.
- **macOS** — For macOS 12 or later, verify the universal ZIP with its accompanying checksum, quit Walia, unzip and drag **Walia.app** to Applications. Apple has not notarized this preview, so macOS stops the first opening. If you trust the download, allow it under System Settings, Privacy & Security, with **Open Anyway**, and keep system protections enabled. It was tested on Apple silicon. The Intel part has never been run on an Intel Mac.

Use the installer listed under **Assets** for your operating system. GitHub’s automatically generated source archives contain the download page files only.

Questions? [contact@walia.run](mailto:contact@walia.run)
