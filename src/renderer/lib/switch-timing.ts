import log from "electron-log/renderer";

/**
 * Diagnostic timing for the multi-second freeze when switching repos/workspaces.
 *
 * The freeze presents as a frozen cursor + no repaint, i.e. the renderer main
 * thread is blocked synchronously (sync IPC and sync fs were ruled out, and
 * xterm.write is async). To find WHERE the seconds go without guessing, this
 * records phase marks across the switch plus a `longtask` observer that reports
 * any main-thread block directly (a longtask callback fires *after* the block,
 * so it reliably captures the duration).
 *
 * Off by default — costs nothing unless explicitly enabled. To capture in a
 * packaged build: open DevTools, run `localStorage.SWITCH_TIMING = "1"`, reload,
 * then switch repos. Lines print to the DevTools console AND persist to
 * `userData/logs/main.log` via the electron-log bridge (set up in main's
 * crash-diagnostics). Set the flag back to "0" (or remove it) to stop.
 */
const PREFIX = "[switch-timing]";
const FLAG_KEY = "SWITCH_TIMING";

function isEnabled(): boolean {
	try {
		return localStorage.getItem(FLAG_KEY) === "1";
	} catch {
		return false;
	}
}

let switchId = 0;
let startedAt: number | null = null;
let activeWorkspaceId = "";

function emit(message: string, level: "info" | "warn" = "info"): void {
	if (level === "warn") {
		console.warn(message);
		log.warn(message);
	} else {
		console.log(message);
		log.info(message);
	}
}

/** Call at the start of a workspace/repo switch (the navigation funnel). */
export function beginSwitch(workspaceId: string): void {
	if (!isEnabled()) return;
	switchId += 1;
	startedAt = performance.now();
	activeWorkspaceId = workspaceId;
	emit(`${PREFIX} #${switchId} begin workspace=${workspaceId}`);
}

/** Record a phase boundary, with elapsed ms since the switch began. */
export function markSwitch(label: string): void {
	if (!isEnabled() || startedAt === null) return;
	const dt = Math.round(performance.now() - startedAt);
	emit(
		`${PREFIX} #${switchId} ${label} +${dt}ms (workspace=${activeWorkspaceId})`,
	);
}

let longTaskInstalled = false;

/**
 * Install a one-time `longtask` observer. Any main-thread block above the
 * threshold is logged with its duration and how far into the current switch it
 * occurred — this is the signal that pinpoints the freeze.
 */
export function installSwitchTiming(longTaskThresholdMs = 200): void {
	if (longTaskInstalled) return;
	longTaskInstalled = true;
	if (!isEnabled()) return;
	if (typeof PerformanceObserver === "undefined") return;

	try {
		const observer = new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) {
				if (entry.duration < longTaskThresholdMs) continue;
				const context =
					startedAt === null
						? ""
						: ` (+${Math.round(entry.startTime - startedAt)}ms into switch #${switchId})`;
				emit(
					`${PREFIX} LONGTASK main thread blocked ${Math.round(entry.duration)}ms${context}`,
					"warn",
				);
			}
		});
		observer.observe({ entryTypes: ["longtask"] });
		emit(
			`${PREFIX} enabled — longtask threshold ${longTaskThresholdMs}ms. Switch a repo to capture.`,
		);
	} catch (error) {
		console.error(`${PREFIX} failed to install longtask observer:`, error);
	}
}
