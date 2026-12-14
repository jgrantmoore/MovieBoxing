// MB-030. Makes `import logo from '@/public/.../logo.png'` typecheck in CI.
//
// Next declares image modules through `next-env.d.ts`, which it GENERATES and
// which this project gitignores. That file therefore exists on a developer's
// machine, where `next build` or `next dev` has run, and does not exist in a
// fresh CI checkout - so `npm run typecheck` passed locally and failed on the
// first CI run with:
//
//   app/components/Navbar.tsx(6,26): error TS2307: Cannot find module
//   '@/public/images/Movies/boxingloveL.png' or its corresponding type
//   declarations.
//
// Committing `next-env.d.ts` itself does NOT fix this. Current Next versions
// write `import "./.next/types/routes.d.ts"` into it, so a checkout without a
// `.next` directory - which is exactly what CI has - would simply fail on that
// import instead. This file carries only the reference that declares image
// modules, and depends on nothing that a build has to generate first.
//
// `next build` still uses tsconfig.json, which includes the generated types.
/// <reference types="next/image-types/global" />
