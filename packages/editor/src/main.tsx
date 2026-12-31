// エディタ画面の入口。Aizome のトークン・フォント・コンポーネント CSS を順に読み込む。

import "aizome-tokens.css";
import "./aizome/fonts.css";
import "./aizome/components.css";
import "@xyflow/react/dist/style.css";
import "./ui/styles.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
