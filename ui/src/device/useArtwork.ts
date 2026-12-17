import { useEffect, useState } from "react";
import { NO_VIDEO_THUMBNAIL } from "../img";
import type { Entry } from "./library";
import { readFile } from "./media";
import { usePrefix } from "./native";

export function useArtwork(entry: Entry) {
  const prefix = usePrefix();
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (entry.native) return;
    let active = true;
    let objectUrl: string | undefined;
    void readFile(entry.key + ":image").then(file => {
      if (active && file) setUrl(objectUrl = URL.createObjectURL(file));
    }).catch(() => {});
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [entry.key, entry.artwork, entry.native]);
  return entry.native && prefix ? `${prefix}image/${entry.id}` : url || NO_VIDEO_THUMBNAIL;
}