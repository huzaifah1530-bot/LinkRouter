/**
 * Extension menu (the sheet that opens from Safari's extension button).
 * Shows what LinkRouter will do on this page, "Open in <App>" and "Pause on this site".
 */
import type { PopupInfo } from "./protocol.js";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function setText(id: string, text: string): void {
  $(id).textContent = text;
}

function show(id: string, visible: boolean): void {
  $(id).hidden = !visible;
}

function reasonText(reason: string): string {
  switch (reason) {
    case "no-swap":
      return "No swap matches this page.";
    case "conversion-failed":
      return "A swap matches, but it couldn't convert this link.";
    case "disabled":
      return "LinkRouter is turned off.";
    default:
      return "This page stays in Safari.";
  }
}

async function render(): Promise<void> {
  let info: PopupInfo;
  try {
    info = await browser.runtime.sendMessage<PopupInfo>({ type: "popup" });
  } catch (error) {
    setText("status-title", "LinkRouter isn't responding");
    setText("status-detail", String(error));
    return;
  }

  show("disabled-banner", !info.enabled);
  show("error-banner", Boolean(info.error));
  if (info.error) setText("error-detail", "Open the LinkRouter app once so the extension can read your settings.");

  const host = info.host ?? "this page";
  setText("site", host);

  if (!info.handled) {
    setText("status-title", "Not handled");
    setText("status-detail", "None of your apps use this website.");
    show("open-button", false);
    show("pause-row", false);
    return;
  }

  show("pause-row", true);
  const pause = $<HTMLInputElement>("pause-toggle");
  pause.checked = info.paused;
  setText("pause-label", `Pause on ${host}`);
  pause.onchange = async () => {
    if (!info.host) return;
    await browser.runtime.sendMessage({ type: "setPaused", host: info.host, paused: pause.checked });
  };

  const d = info.decision;
  const button = $<HTMLButtonElement>("open-button");
  if (d && d.action === "swap") {
    setText("status-title", d.profileName);
    setText("status-detail", d.swapName);
    button.textContent = `Open in ${d.profileName}`;
    show("open-button", true);
    button.onclick = async () => {
      button.disabled = true;
      const result = await browser.runtime.sendMessage<{ ok: boolean; error?: string }>({ type: "openInApp" });
      if (!result?.ok) {
        setText("status-detail", result?.error ?? "Couldn't open the app.");
        button.disabled = false;
      } else {
        window.close();
      }
    };
  } else {
    const name = d && d.action === "none" && d.match ? d.match.profileName : "Handled site";
    setText("status-title", name);
    setText("status-detail", d && d.action === "none" ? reasonText(d.reason) : "This page stays in Safari.");
    show("open-button", false);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  $<HTMLAnchorElement>("open-app").href = "linkrouter://";
  void render();
});
