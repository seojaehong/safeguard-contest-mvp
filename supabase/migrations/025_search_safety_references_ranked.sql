-- Production has a search_doc GIN. A database replayed from migration 004
-- has an expression GIN instead. Select the indexed operand once at install.
begin;
do $install$
declare
  doc_type regtype;
  indexed_document text;
begin
  select a.atttypid::regtype into doc_type from pg_catalog.pg_attribute a
  where a.attrelid = 'public.safety_reference_items'::regclass
    and a.attname = 'search_doc' and not a.attisdropped;
  if doc_type = 'pg_catalog.tsvector'::regtype then
    indexed_document := 'i.search_doc';
  elsif doc_type is null then
    indexed_document := $legacy$to_tsvector('simple', coalesce(i.title, '') || ' ' || coalesce(i.summary, '') || ' ' || coalesce(i.body, ''))$legacy$;
  else
    raise exception 'Expected safety_reference_items.search_doc to be tsvector, found %', doc_type;
  end if;

  execute format($definition$
    create or replace function public.search_safety_references_ranked(
      q text, result_limit integer default 12, item_type_filter text default null
    ) returns table (
      id text, source_id text, item_type text, category text, subcategory text,
      title text, summary text, body text, keywords text[], risk_tags text[],
      primary_documents text[], controls text[], payload jsonb, country text,
      language text, review_status text, legal_basis_scope text, task_ids text[]
    )
    language sql stable security invoker set search_path = pg_catalog
    as $ranked$
      -- Long photo descriptions can match on individual lexemes. OR preserves
      -- candidates when inflections or observations have no exact match.
      with terms as (
        select string_agg(plainto_tsquery('simple', word)::text, ' | ')::tsquery as query
        from unnest(tsvector_to_array(to_tsvector('simple', left($1, 4000)))) as words(word)
      )
      select i.id, i.source_id, i.item_type, i.category, i.subcategory,
             i.title, i.summary, i.body, i.keywords, i.risk_tags,
             i.primary_documents, i.controls, i.payload, i.country,
             i.language, i.review_status, i.legal_basis_scope, i.task_ids
      from public.safety_reference_items i cross join terms
      where %1$s @@ terms.query and i.review_status = 'published'
        and case when $3 is not null then i.item_type = $3 else i.item_type not in
          ('construction-accident-case', 'construction-risk-profile', 'risk-assessment-row',
           'chemical-risk-assessment', 'hazard-prediction-training') end
      order by ts_rank(%1$s, terms.query) desc, i.id
      limit least(greatest(coalesce($2, 12), 1), 50)
    $ranked$
  $definition$, indexed_document);
end
$install$;

revoke all on function public.search_safety_references_ranked(text, integer, text) from public, anon, authenticated;
grant execute on function public.search_safety_references_ranked(text, integer, text) to service_role;
notify pgrst, 'reload schema';
commit;
-- Rollback: drop function public.search_safety_references_ranked(text, integer, text);
-- Then notify pgrst, 'reload schema';
