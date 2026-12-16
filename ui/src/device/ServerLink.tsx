import { Server } from "lucide-react";

export function ServerLink() {
  return <a className="device-server" href="ytzero-app://setup"><Server size={15} />{location.host} · Change server</a>;
}