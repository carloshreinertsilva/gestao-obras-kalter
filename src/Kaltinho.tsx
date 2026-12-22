// Kaltinho, o mascote do assistente: corpo parado, braço e piscada em camadas, movimento por CSS (kaltinho.css).
// Imagens recortadas a partir dos originais em C:\Kalter\kaltinho (recortar.py e camadas.py).
import type { CSSProperties } from "react";
import type { PoseKaltinho } from "./kaltinhoPose";
import base from "./assets/kaltinho/base_corpo.webp";
import escutando from "./assets/kaltinho/escutando_corpo.webp";
import pensando from "./assets/kaltinho/pensando_corpo.webp";
import pensandoBraco from "./assets/kaltinho/pensando_braco.webp";
import escrevendo from "./assets/kaltinho/escrevendo_corpo.webp";
import escrevendoBraco from "./assets/kaltinho/escrevendo_braco.webp";
import feliz from "./assets/kaltinho/feliz_corpo.webp";
import felizBraco from "./assets/kaltinho/feliz_braco.webp";
import muitoFeliz from "./assets/kaltinho/muito_feliz_corpo.webp";
import piscada from "./assets/kaltinho/piscada.webp";
import "./kaltinho.css";

const POSES: Record<PoseKaltinho, { corpo: string; braco?: string }> = {
  base: { corpo: base },
  escutando: { corpo: escutando },
  pensando: { corpo: pensando, braco: pensandoBraco },
  escrevendo: { corpo: escrevendo, braco: escrevendoBraco },
  feliz: { corpo: feliz, braco: felizBraco },
  muito_feliz: { corpo: muitoFeliz },
};

// Com `todas`, as poses ficam prontas na página e só a atual aparece: a troca não pisca enquanto a imagem carrega.
export default function Kaltinho({ pose = "base", largura, todas = false }: { pose?: PoseKaltinho; largura: number; todas?: boolean }) {
  const lista = todas ? (Object.keys(POSES) as PoseKaltinho[]) : [pose];
  return (
    <span className="kaltinho" style={{ "--kaltinho-l": `${largura}px` } as CSSProperties} aria-hidden="true">
      {lista.map((p) => (
        <span key={p} className={`kaltinho-pose kaltinho-${p}`} style={p === pose ? undefined : { visibility: "hidden", animation: "none" }}>
          <img src={POSES[p].corpo} alt="" draggable={false} />
          {p !== "muito_feliz" && p === pose && <img src={piscada} alt="" draggable={false} className="kaltinho-piscada" />}
          {POSES[p].braco && <img src={POSES[p].braco} alt="" draggable={false} className="kaltinho-braco" />}
        </span>
      ))}
    </span>
  );
}
