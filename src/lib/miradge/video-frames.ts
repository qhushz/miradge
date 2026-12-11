// Reads a video file in the browser and returns evenly spaced still frames as JPEG Files,
// so a vision model can "watch" it. Nothing is uploaded until the user sends the message.

export async function extractVideoFrames(file: File, count = 4, maxSide = 1024): Promise<File[]> {
  if (file.size > 300 * 1024 * 1024) throw new Error("videos are limited to 300 MB.");
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.preload = "auto";
    video.playsInline = true;
    video.src = url;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("couldn't read this video format.")), 20_000);
      video.onloadedmetadata = () => { clearTimeout(t); resolve(); };
      video.onerror = () => { clearTimeout(t); reject(new Error("couldn't read this video format.")); };
    });
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const scale = Math.min(1, maxSide / Math.max(video.videoWidth || 1, video.videoHeight || 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round((video.videoWidth || 640) * scale));
    canvas.height = Math.max(1, Math.round((video.videoHeight || 360) * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("couldn't read this video.");
    const frames: File[] = [];
    const base = file.name.replace(/\.[^.]+$/, "");
    for (let i = 0; i < count; i++) {
      const at = duration ? duration * ((i + 0.5) / count) : 0;
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("couldn't read frames from this video.")), 15_000);
        video.onseeked = () => { clearTimeout(t); resolve(); };
        video.currentTime = at;
      });
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.82));
      if (!blob) throw new Error("couldn't read frames from this video.");
      frames.push(new File([blob], `${base}-frame-${i + 1}.jpg`, { type: "image/jpeg" }));
    }
    return frames;
  } finally {
    URL.revokeObjectURL(url);
  }
}
