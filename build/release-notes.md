## Orbittest_Client v1.3.0

Orbittest_Client is now **open source under the MIT license**, and **every feature is free** for everyone. This release also adds load testing, a built-in terminal, and one-click file downloads.

### 🆓 Open source, and everything unlocked

The source code is now public on [GitHub](https://github.com/abhay-1994/Orbittest_client). The Free / Pro plans and license keys are gone, so these are now available to everyone with no limits:

- **HTML / JSON run reports**
- **Ghost mock server**
- **Beacon Chaos Mode**, and Beacon capture with **no session time limit**
- **Unlimited collections**

If you had a license key, there's nothing to do: the app no longer needs it.

### ✨ New

**⚡ Surge — load & stress testing**
Fire a saved request from up to 500 virtual users with ramp-up, and stop after a duration, a request count, or a fixed number of iterations per user. Watch throughput and latency live, then read a plain-English report: what each number means, where the target started to struggle, how it compares with your last run, and what to try next. Export it as HTML, JSON, or a shareable `.otc` file.

**💻 Integrated terminal**
A real, tabbed terminal (PowerShell, Command Prompt, Git Bash, WSL, zsh, bash) in a bottom drawer that opens in your workspace folder. Sessions keep running when you close the drawer. Open it with **Ctrl+`**.

**💾 Download any response**
Responses that are files (PDFs, images, archives, spreadsheets) now show a file card with a **Download** button, and **Send and Download** saves the response straight to disk as soon as it arrives.

**🖱️ Drag & drop requests**
Drag requests between collections and folders right in the sidebar.

**🔐 Safer script variables**
Scripts can save captured tokens as secrets with `{ secret: true }`. Credential-looking values are flagged automatically, and exports and Git pushes warn you before an unflagged secret leaves your machine.

**👻 Smarter Ghost mock server**
One recorded `GET /users/1` now answers `/users/2`, `/users/42`, and so on, echoing the requested id. Ghost always starts on port **4090** and can simulate realistic or slow latency.

### 🔧 Improved
- Right-click a request tab for **Close**, **Close Others**, and **Close All**.
- **Settings → About** shows the license and links to the source code.
- Downloads and updates now come from the main [Orbittest_Client repository](https://github.com/abhay-1994/Orbittest_client/releases) on GitHub.
- ⚠️ **CLI:** the JUnit reporter's `classname` is now `Collection/Folder/Request Name` instead of `METHOD Request Name`. If a CI script parses it, update the script.

### 🐛 Fixed
- Binary responses (PDFs, images, zip files) are no longer corrupted when you download them.
- The Console drawer now reaches the bottom of the window.
- Ghost now applies the configured latency, handles malformed requests without crashing, and is hardened against a stored-XSS issue in its dashboard.
- Stopping Beacon no longer hangs while a WebSocket or HTTPS connection is still open.

---

The app **auto-updates**: installed copies download and apply this release in the background.
