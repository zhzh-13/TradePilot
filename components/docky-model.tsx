"use client";

import "@google/model-viewer";
import type { ModelViewerElement } from "@google/model-viewer";
import { useEffect, useRef } from "react";

const frontOrbit = "0deg 80deg auto";

export default function DockyModel({ paused, interactive, tourOrbit }: { paused: boolean; interactive: boolean; tourOrbit?: string }) {
  const viewer = useRef<ModelViewerElement>(null);
  useEffect(() => {
    if (interactive && viewer.current) viewer.current.cameraOrbit = frontOrbit;
  }, [interactive]);

  useEffect(() => {
    const model = viewer.current;
    if (!model) return;
    function sync() {
      if (paused) model?.pause();
      else if (model?.availableAnimations.length) model.play();
    }
    model.addEventListener("load", sync);
    sync();
    return () => model.removeEventListener("load", sync);
  }, [paused]);

  return <model-viewer ref={viewer} src="/assets/mascot/docky.glb" poster="/assets/mascot/docky-3d.png"
    alt="Docky" camera-controls={interactive ? "" : undefined} disable-zoom="" disable-pan="" camera-orbit={tourOrbit ?? frontOrbit}
    environment-image="neutral" exposure={1.18} interaction-prompt="none"
    touch-action="pan-y" autoplay={!paused} tabIndex={-1} />;
}
