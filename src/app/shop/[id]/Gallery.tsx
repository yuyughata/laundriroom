"use client";

import { useState } from "react";

/** Product photo gallery: a large image with a thumbnail strip to switch. */
export function Gallery({ images, name }: { images: string[]; name: string }) {
  const [active, setActive] = useState(0);
  const main = images[active] ?? images[0];

  return (
    <div>
      <div className="aspect-square w-full overflow-hidden rounded-card border border-ink/10 bg-ivory">
        {main
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={main} alt={name} className="h-full w-full object-cover" />
          : <div className="flex h-full w-full items-center justify-center text-sm text-slate">No photo</div>}
      </div>
      {images.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {images.map((u, i) => (
            <button key={u} type="button" onClick={() => setActive(i)}
              className={`h-16 w-16 overflow-hidden rounded-card border ${i === active ? "border-ink" : "border-ink/15"}`}
              aria-label={`Photo ${i + 1}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
