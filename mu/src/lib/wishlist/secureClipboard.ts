const retryWindowMs = 60_000;

let pendingText: string | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;

export async function copyWithAutoClear(text: string, clearAfterMs = 30_000): Promise<void> {
    await navigator.clipboard.writeText(text);
    if (pendingTimer) clearTimeout(pendingTimer);
    pendingText = text;
    pendingTimer = setTimeout(() => void clearIfStillOurs(Date.now()), clearAfterMs);
}


async function clipboardStillHolds(text: string): Promise<boolean | null> {
    try {
        const status = await navigator.permissions.query({ name: "clipboard-read" as PermissionName });
        if (status.state !== "granted") return null;
        return (await navigator.clipboard.readText()) === text;
    } catch {
        return null;
    }
}

async function clearIfStillOurs(timerEndedAt: number): Promise<void> {
    const text = pendingText;
    pendingTimer = null;
    if (text === null) return;

    if ((await clipboardStillHolds(text)) === false) {
        pendingText = null;
        return;
    }
    try {
        await navigator.clipboard.writeText("");
        pendingText = null;
    } catch {
        const retry = () => {
            if (pendingText === text && Date.now() - timerEndedAt < retryWindowMs) {
                void clearIfStillOurs(timerEndedAt);
            } else if (pendingText === text) {
                pendingText = null;
            }
        };
        window.addEventListener("focus", retry, { once: true });
    }
}