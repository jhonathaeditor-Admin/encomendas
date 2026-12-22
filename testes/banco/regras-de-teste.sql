-- Regras de acesso para o banco de TESTE (a base em uso tem as regras dela).
-- A versão 2 lê e grava pelas funções v2_*; direto nas tabelas ela só precisa do próprio perfil e das fotos.
create policy teste_perfil on public.perfis for select to authenticated using (id = auth.uid());
create policy teste_foto_ver on storage.objects for select to authenticated using (bucket_id = 'comprovantes' and public.meu_papel() is not null);
create policy teste_foto_enviar on storage.objects for insert to authenticated with check (bucket_id = 'comprovantes' and public.meu_papel() is not null);
-- A página atual acessa as tabelas direto. Isto basta para ela funcionar no simulador, ao lado da versão 2 (testes/telas/juntas.mjs).
do $$ declare t text; begin
  foreach t in array array['moradores', 'encomendas', 'historico_status', 'notificacoes', 'uploads_planilha'] loop
    execute format('create policy teste_ler on public.%I for select to authenticated using (public.meu_papel() is not null)', t);
    execute format('create policy teste_incluir on public.%I for insert to authenticated with check (%s)', t, case when t in ('moradores', 'uploads_planilha') then 'public.meu_papel() = ''gestao''' else 'public.meu_papel() is not null' end);
  end loop;
end $$;
create policy teste_mudar on public.encomendas for update to authenticated using (public.meu_papel() is not null);
create policy teste_mudar on public.moradores for update to authenticated using (public.meu_papel() = 'gestao');
create policy teste_excluir on public.encomendas for delete to authenticated using (public.meu_papel() = 'gestao');
