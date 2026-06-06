// Allow importing .sql files as embedded text:
//   import sql from './migrations/001.sql' with { type: 'text' };
// Bun's `text` loader inlines them, which is what makes `bun build --compile`
// carry the migrations inside the single-file binary.
declare module '*.sql' {
  const content: string;
  export default content;
}
