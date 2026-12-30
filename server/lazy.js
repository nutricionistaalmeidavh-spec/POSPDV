// Bibliotecas pesadas (Excel, PDF e certificado) somam centenas de arquivos. Carregar tudo na partida
// atrasa a abertura em disco lento ou com antivírus examinando cada um; aqui elas só entram no primeiro uso.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const excel = () => require('exceljs');
export const pdfDocument = () => require('pdfkit');
export const forgeLib = () => require('node-forge');
