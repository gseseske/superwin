import { app, crashReporter } from "electron";
import log from "electron-log/main";

/**
 * Local-only crash diagnostics for packaged builds.
 *
 * `lib/sentry.ts` only initializes when `SENTRY_DSN_DESKTOP` is set AND the
 * build is production — so on local fork builds it is effectively disabled,
 * and even when enabled it reports to a remote we can't read. That left
 * "the whole window vanished" crashes with no on-disk evidence: native crashes
 * (e.g. GPU-process death) often produce no Windows Error Reporting entry, and
 * the JS-level fatal handlers previously only wrote to a console the packaged
 * build discards.
 *
 * This wires up purely local capture so the next vanish leaves a trace:
 *  1. `crashReporter` writes native minidumps (main / GPU / renderer / utility)
 *     to `app.getPath("crashDumps")`. Nothing is uploaded.
 *  2. `electron-log` persists to `userData/logs/main.log`; the fatal-path
 *     handlers in `index.ts` / `windows/main.ts` log through it.
 *
 * Must run before the first renderer/GPU process is created so those processes
 * inherit the crash handler — call it at main startup, before `app.whenReady()`.
 */
export function setupCrashDiagnostics(): void {
	// uploadToServer:false keeps every dump on this machine; `submitURL` is not
	// required in that mode. This is the only path that captures native crashes
	// which leave no Windows Error Reporting (WER) record.
	try {
		crashReporter.start({
			productName: app.name,
			uploadToServer: false,
			compress: true,
		});
	} catch (error) {
		console.error("[crash-diagnostics] crashReporter.start failed:", error);
	}

	try {
		// Sets up the renderer -> main IPC log bridge and the file transport.
		log.initialize();
		log.transports.file.level = "info";

		let crashDumpDir = "<unavailable>";
		try {
			crashDumpDir = app.getPath("crashDumps");
		} catch {
			// Path not resolvable yet on this platform; minidumps still land in
			// the default userData/Crashpad location once a crash occurs.
		}
		log.info(
			`[crash-diagnostics] ready — minidumps: ${crashDumpDir}, log: ${log.transports.file.getFile().path}`,
		);
	} catch (error) {
		console.error("[crash-diagnostics] electron-log setup failed:", error);
	}
}
