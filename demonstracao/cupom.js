// O cupom é desenhado pelo código de verdade. Aqui ele aparece na página; só vai para a impressora se a pessoa pedir nos controles.
import { desenharCupom, paraImpressora } from '../v2/cupom.js';
export * from '../v2/cupom.js';
export async function imprimir(e) {
  const c = await desenharCupom(e);
  parent.DEMO.avisar('cupom', c.toDataURL('image/png'));
  if (parent.DEMO.cfg.impressora === 'aparelho')
    top.location.href = `intent:base64,${paraImpressora(c)}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;
}
