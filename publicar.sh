#!/bin/bash
# Copia a pasta v2/ para o repositório do endereço curto, https://spaziomontero.github.io/
# Uso: ./publicar.sh <pasta do clone de spaziomontero/spaziomontero.github.io>    e depois: git push, dentro dela.
# Só copia o que já está na ramificação principal daqui: os dois endereços ficam sempre com a mesma versão.
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"
LA="$(cd "${1:?diga a pasta do outro repositório}" && pwd)"
git -C "$LA" remote get-url origin | grep -qi 'spaziomontero/spaziomontero.github.io' || { echo "esta não é a pasta do endereço curto: $LA"; exit 1; }
git -C "$AQUI" fetch -q origin main
[ -z "$(git -C "$AQUI" status --porcelain -- v2)" ] && git -C "$AQUI" diff --quiet origin/main -- v2 || { echo "a pasta v2 daqui está diferente da publicada; junte na main primeiro"; exit 1; }
find "$LA" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -R "$AQUI/v2/." "$LA/"
touch "$LA/.nojekyll"
cat > "$LA/README.md" <<'FIM'
# Central de Encomendas

Página publicada em https://spaziomontero.github.io/

Não edite aqui: estes arquivos são copiados da pasta `v2/` de [jhonathaeditor-admin/encomendas](https://github.com/jhonathaeditor-admin/encomendas) pelo `publicar.sh` de lá. O código, os testes e as instruções ficam nesse repositório.
FIM
git -C "$LA" add -A
if git -C "$LA" diff --cached --quiet; then echo "nada mudou"; else
  git -C "$LA" commit -q -m "Central de Encomendas, versão $(git -C "$AQUI" rev-parse --short origin/main)" ${ASSINATURA:+-m "$ASSINATURA"}
  echo "pronto: $(git -C "$LA" log -1 --format='%h %s')"
fi
