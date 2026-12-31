import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// Gera o painel de estoque avulso em um arquivo só (JS e CSS dentro do HTML), sem dados: dist-estoque/estoque-avulso.html
const umArquivoSo = (): Plugin => ({
  name: "um-arquivo-so",
  enforce: "post",
  generateBundle(_, pacote) {
    const html = Object.values(pacote).find((a) => a.fileName.endsWith(".html"));
    if (!html || html.type !== "asset") return;
    let texto = String(html.source).replace(/<script type="module"[^>]*><\/script>|<link rel="(stylesheet|modulepreload)"[^>]*>/g, "");
    for (const a of Object.values(pacote)) {
      if (a.type === "chunk") texto = texto.replace("</body>", () => `<script type="module">${a.code.replace(/<\/script/g, "<\\/script")}</script></body>`);
      else if (a.fileName.endsWith(".css")) texto = texto.replace("</head>", () => `<style>${a.source}</style></head>`);
      if (a !== html) delete pacote[a.fileName];
    }
    html.source = texto;
  },
});

export default defineConfig({
  plugins: [react(), umArquivoSo()],
  publicDir: false,
  build: { outDir: "dist-estoque", rollupOptions: { input: "estoque-avulso.html" } },
});
