import { useSyncExternalStore } from "react";

type Message = { type: string; uuid?: string; prefix?: string; id?: string; status?: string; restricted?: boolean; value?: number; token?: string };
let port: MessagePort | undefined;
let prefix = "";
let account: string | undefined;
export let inBackground = false;
const listeners = new Set<(message: Message) => void>();
export function listen(handler: (message: Message) => void) {
  listeners.add(handler);
  return () => { listeners.delete(handler); };
}
function receive(message: Message) {
  if (message.type === "activity") inBackground = !message.value;
  if (message.type === "store") {
    if (!account || message.uuid !== account) return;
    prefix = message.prefix ?? "";
  }
  for (const listener of listeners) listener(message);
}
export const available = () => !!port;
export const mediaUrl = (id: string) => prefix ? `${prefix}${id}` : "";
export const usePrefix = () => useSyncExternalStore(listen, () => prefix);
export function send(type: string, values: Record<string, unknown> = {}) {
  if (type === "logout") { prefix = ""; account = undefined; }
  if (type === "account" && typeof values.uuid === "string") account = values.uuid;
  port?.postMessage(JSON.stringify({ type, ...values }));
}

if (typeof window !== "undefined") window.addEventListener("message", event => {
  if (event.source !== null || event.data !== "ytzero:android" || event.ports.length !== 1) return;
  port?.close();
  port = event.ports[0];
  port.onmessage = ({ data }) => receive(JSON.parse(data));
  receive({ type: "ready" });
});