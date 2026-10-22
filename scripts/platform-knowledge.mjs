import ts from 'typescript';
import { z } from 'zod';
import { createHash } from 'node:crypto';
const id = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const audiences = z.array(id).min(1).max(16);
const refs = z.array(id).max(20);
const platformSchema = z.object({ id, name:z.string().min(1).max(100), version:z.string().min(1).max(64), reviewedAt:z.string().datetime(), reviewedBy:z.string().min(1).max(100), source:z.string().min(1).max(256), sourceRevision:z.string().regex(/^[a-f0-9]{40}$/), allowedExternalHosts:z.array(z.string().regex(/^[a-z0-9.-]+$/)).max(20) }).strict();
const linkSchema = z.object({ id,label:z.string().min(1).max(200),url:z.string().min(1).max(512),audiences }).strict();
const featureSchema = z.object({ id,title:z.string().min(1).max(200),aliases:z.array(z.string().min(1).max(100)).max(20),tags:z.array(z.string().min(1).max(64)).max(20),guideIds:refs,linkIds:refs,audiences }).strict();
const guideSchema = z.object({ id,title:z.string().min(1).max(200),audiences,linkIds:refs,reviewedAt:z.string().datetime(),source:z.string().min(1).max(256) }).strict();
export function parseYamlSubset(text) {
  // JSON is a strict, unambiguous YAML 1.2 subset. No tags, aliases or implicit coercion.
  return JSON.parse(text);
}
function unique(items, label) { const ids = new Set(); for(const item of items) { if(ids.has(item.id)) throw new Error(`Duplicate ${label}: ${item.id}`); ids.add(item.id); } return ids; }
export function validateLink(url, hosts=[]) {
  if(/[\\\s<>`]/.test(url)) throw new Error('Unsafe link');
  const decoded=decodeURIComponent(url);
  if(decoded.startsWith('//') || /[{}:]/.test(decoded.split(/[?#]/)[0].replace(/^https:\/\//,''))) throw new Error('Dynamic or unsafe link');
  if(url.startsWith('/') && !decoded.startsWith('//')) { const parsed=new URL(url,'https://internal.invalid'); if(parsed.origin!=='https://internal.invalid' || parsed.search || parsed.hash) throw new Error('Non-static internal link'); return; }
  const parsed=new URL(url); if(parsed.protocol!=='https:' || parsed.username || parsed.password || !hosts.includes(parsed.hostname)) throw new Error('External link is not approved');
}
export function compileKnowledge({platform,links,features,guides}, routeSource='') {
  platform=platformSchema.parse(platform); links=z.array(linkSchema).max(100).parse(links); features=z.array(featureSchema).max(100).parse(features);
  const linkIds=unique(links,'link'), featureIds=unique(features,'feature'); void featureIds;
  guides=guides.map(({metadata,body})=>({...guideSchema.parse(metadata),body:z.string().min(1).max(6000).parse(body.trim())}));
  const guideIds=unique(guides,'guide');
  const routePaths=new Set();
  const file=ts.createSourceFile('routes.jsx',routeSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.JSX);
  const visit=node=>{
    if((ts.isJsxOpeningElement(node)||ts.isJsxSelfClosingElement(node)) && node.tagName.getText(file)==='Route') {
      for(const attribute of node.attributes.properties) if(ts.isJsxAttribute(attribute) && attribute.name.getText(file)==='path' && attribute.initializer && ts.isStringLiteral(attribute.initializer)) routePaths.add(attribute.initializer.text);
    }
    ts.forEachChild(node,visit);
  };
  visit(file);
  for(const link of links) {
    validateLink(link.url,platform.allowedExternalHosts);
    if(link.url.startsWith('/')) {
      // Starter pack contains static learner routes verified against the actual route source.
      const relative=link.url.replace('/learner/','');
      if(platform.id!=='skillpassport' || !link.url.startsWith('/learner/') || (!routePaths.has('/learner/*') || !routePaths.has(relative))) throw new Error(`Unverified route: ${link.url}`);
    }
  }
  const audiencesMatch=(owner,reference)=>owner.audiences.every(a=>reference.audiences.includes(a));
  for(const entry of [...features,...guides]) for(const ref of entry.linkIds) { const link=links.find(l=>l.id===ref); if(!linkIds.has(ref)||!audiencesMatch(entry,link)) throw new Error(`Invalid link reference: ${ref}`); }
  for(const feature of features) for(const ref of feature.guideIds) { const guide=guides.find(g=>g.id===ref); if(!guideIds.has(ref)||!audiencesMatch(feature,guide)) throw new Error(`Invalid guide reference: ${ref}`); }
  for(const guide of guides) {
    if(/<\/?[a-z]|!\[|\]\(|https?:\/\//i.test(guide.body)) throw new Error('Guide must use reviewed link IDs, not embedded links or HTML');
  }
  const sorted={platform,links:[...links].sort((a,b)=>a.id.localeCompare(b.id)),features:[...features].sort((a,b)=>a.id.localeCompare(b.id)),guides:[...guides].sort((a,b)=>a.id.localeCompare(b.id))};
  return {...sorted,hash:createHash('sha256').update(JSON.stringify(sorted)).digest('hex')};
}
