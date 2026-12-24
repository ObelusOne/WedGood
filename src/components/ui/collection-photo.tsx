"use client";

import { ImageIcon } from "lucide-react";
import { useCallback, useState } from "react";
import { cn } from "@/lib/cn";

/**
 * A photo from an authenticated route, or a quiet placeholder. When the image can't load (a
 * missing or unreadable file), the placeholder takes its place, so a card never shows a broken
 * image (RD-07C). With `alt` the placeholder says which photo is missing; without it the photo is
 * decorative and the placeholder is too.
 */
export function CollectionPhoto({
  src,
  className,
  fit = "cover",
  alt = "",
  loading = "lazy",
  collapseWhenMissing = false,
  natural = false,
}: {
  src?: string | undefined;
  className?: string;
  fit?: "cover" | "contain";
  alt?: string;
  loading?: "lazy" | "eager";
  /** A cover that repeats a photo shown elsewhere takes no space when it can't load. */
  collapseWhenMissing?: boolean;
  /**
   * Keep the photo's own shape (a masonry board, RF-07F): the image sets the height instead of
   * filling a fixed box. The placeholder, before or instead of the photo, is 4:3.
   */
  natural?: boolean;
}) {
  // Failure is remembered for the address that failed, so a new photo gets a fresh try.
  const [failed, setFailed] = useState<string | null>(null);
  // An image that failed before this page hydrated has already fired its error event.
  const check = useCallback(
    (img: HTMLImageElement | null) => {
      if (img && src && img.complete && img.naturalWidth === 0) setFailed(src);
    },
    [src],
  );
  const missing = failed === src;
  if (missing && collapseWhenMissing) return null;
  const shown = src !== undefined && src !== "" && !missing;

  return (
    <div
      className={cn(
        "relative overflow-hidden bg-surface-sunken",
        natural && !shown && "aspect-[4/3]",
        className,
      )}
    >
      {shown ? (
        // Authenticated routes stream private images with the viewer's cookies.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={check}
          src={src}
          alt={alt}
          loading={loading}
          onError={() => setFailed(src)}
          className={cn(
            natural ? "block h-auto w-full" : "absolute inset-0 size-full",
            fit === "contain" ? "object-contain" : "object-cover",
          )}
        />
      ) : (
        <div
          className="flex size-full flex-col items-center justify-center gap-1 p-3 text-center text-ink-muted"
          data-photo-missing={missing ? "" : undefined}
          {...(!alt && { "aria-hidden": true })}
        >
          <ImageIcon aria-hidden="true" className="size-6 opacity-60" />
          {missing && alt && <p className="text-body-sm wrap-anywhere">Photo unavailable: {alt}</p>}
        </div>
      )}
    </div>
  );
}
