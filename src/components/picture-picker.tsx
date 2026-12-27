"use client";

import { useState, useTransition, type DragEvent } from "react";
import { uploadPicture } from "@/actions/takes";

const MAX_SIDE = 2048;

/** Makes the picture smaller in the browser, so a large photo uploads quickly on a phone too. */
async function shrink(file: File): Promise<Blob> {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  const pen = canvas.getContext("2d")!;
  pen.fillStyle = "#fff"; // behind transparent parts
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No picture"))), "image/jpeg", 0.88),
  );
}

type PicturePickerProps = { pictureId: string | null; onChange: (id: string | null) => void };

/** Where the picture for an animated shot is chosen, dropped, shown and removed. */
export function PicturePicker({ pictureId, onChange }: PicturePickerProps) {
  const [error, setError] = useState<string>();
  const [isOver, setOver] = useState(false);
  const [isPending, startTransition] = useTransition();

  const add = (file: File | undefined) => {
    if (!file || isPending) return;
    setError(undefined);
    startTransition(async () => {
      let picture: Blob;
      try {
        picture = await shrink(file);
      } catch {
        return setError("This file can't be opened as a picture. Use a JPEG, PNG or WebP.");
      }
      try {
        const form = new FormData();
        form.set("picture", picture, "picture.jpg");
        const result = await uploadPicture(form);
        if (result.error !== undefined) setError(result.error);
        else onChange(result.id);
      } catch {
        setError("The connection dropped. Try again.");
      }
    });
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    add(event.dataTransfer.files[0]);
  };

  return (
    <div>
      <p className="mb-3 font-medium">Your picture</p>
      {pictureId ? (
        <div className="relative grid h-[260px] place-items-center overflow-hidden rounded-[9px] bg-black/40">
          {/* Private, so the image optimiser must not keep a copy. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/media/${pictureId}/source`} alt="The picture to animate" className="size-full object-contain" />
          <button type="button" onClick={() => onChange(null)} className="button-line absolute top-3 right-3 bg-room">
            Remove
          </button>
        </div>
      ) : (
        <label
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
          className={`drop-zone ${isOver ? "bg-panel" : "bg-seat"} ${isPending ? "developing" : ""}`}
        >
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={isPending}
            onChange={(event) => {
              add(event.target.files?.[0]);
              event.target.value = ""; // so the same file can be chosen again
            }}
            className="sr-only"
          />
          <span role="status" className="text-[1.1rem] font-semibold">
            {isPending ? "Checking your picture…" : "Choose a picture, or drop it here"}
          </span>
          <span className="max-w-[46ch] leading-relaxed text-dim">
            Only use pictures you have the right to use, and people only with their permission. We delete it after a day.
          </span>
        </label>
      )}
      <p aria-live="polite" className="mt-2 leading-snug text-alert empty:hidden">
        {error}
      </p>
    </div>
  );
}
