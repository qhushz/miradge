import type { SceneId } from "./space";
export type Kind = "video" | "memory" | "keyboard" | "help" | "apps" | "g2048" | "ttt" | "pairs" | "maps" | "home" | "controls" | "store" | "worlds";
export type Win = { id: string; kind: Kind; az: number; el: number; w: number };
export type Lm = { x: number; y: number }[];
export type HandView = { id: number; fx: number; fy: number; pinch: boolean; lm: Lm };
export type VideoHit = { id: string; title: string };
export type Ctx = {
  memory: string[]; remember: (t: string) => void; setMemory: (m: string[]) => void;
  playing: string; setPlaying: (id: string) => void; videoHits: VideoHit[]; videoBusy: boolean;
  searchVideos: (q: string) => Promise<void>; playUrlOrId: (s: string) => boolean;
  typeKey: (k: string) => void; closeWin: (id: string) => void; openApp: (k: Kind) => void;
  dim: number; setDim: (v: number) => void; glass: number; setGlass: (v: number) => void; size: number; setSize: (v: number) => void; frost: boolean; setFrost: (v: boolean) => void;
  spaceOn: boolean; toggleSpace: () => void; scene: SceneId; setScene: (s: SceneId) => void;
};
