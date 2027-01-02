import type { MetadataRoute } from "next";
import { INTAKE_ACCEPT } from "@/domain/intake/file-types";

/**
 * The installable app (ADR-002, INTAKE-9). On Android the installed app is a share target: what
 * is shared to it is posted to /share, which checks it and asks which wedding it is for. No
 * service worker: nothing private is cached on the device.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/app",
    name: "Wedding Workspace",
    short_name: "Wedding",
    description: "Discover, compare and bring every detail of your wedding together.",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    background_color: "#FBF9F6",
    theme_color: "#FBF9F6",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    share_target: {
      action: "/share",
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "title",
        text: "text",
        url: "url",
        files: [{ name: "files", accept: INTAKE_ACCEPT.split(",") }],
      },
    },
  };
}
