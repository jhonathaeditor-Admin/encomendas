-- Regras de acesso mínimas para o banco de teste. A versão 2 lê e grava pelas funções v2_*;
-- direto nas tabelas ela só precisa disto: o próprio perfil e as fotos. (A base em uso tem as regras dela.)
create policy teste_perfil on public.perfis for select to authenticated using (id = auth.uid());
create policy teste_foto_ver on storage.objects for select to authenticated using (bucket_id = 'comprovantes' and public.meu_papel() is not null);
create policy teste_foto_enviar on storage.objects for insert to authenticated with check (bucket_id = 'comprovantes' and public.meu_papel() is not null);
