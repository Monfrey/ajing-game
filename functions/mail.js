// Envio dos e-mails gravados na coleção "mail" (cadastro recebido, aprovado e recusado).
// Substitui a extensão Trigger Email, que o Firebase desativa em 31/03/2027.
// Custo: roda uma vez por e-mail. Sem leituras extras além do próprio documento.
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { defineSecret } = require('firebase-functions/params');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const logger = require('firebase-functions/logger');

const GMAIL_APP_PASSWORD = defineSecret('GMAIL_APP_PASSWORD');
const SENDER = 'cadastro.ajing.game.br@gmail.com';
const FROM = `Ajing Game <${SENDER}>`;

exports.sendQueuedMail = onDocumentCreated({
  document: 'mail/{mailId}',
  region: 'southamerica-east1',
  secrets: [GMAIL_APP_PASSWORD],
  memory: '256MiB',
  timeoutSeconds: 60,
  maxInstances: 3
}, async event => {
  const snap = event.data;
  if (!snap) return;
  const ref = snap.ref, db = getFirestore();

  // O Firestore pode entregar o mesmo evento mais de uma vez: só quem marcar o documento primeiro envia.
  const mail = await db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (!current.exists || current.data().delivery) return null;
    tx.update(ref, { delivery: { state: 'PROCESSING', startTime: FieldValue.serverTimestamp() } });
    return current.data();
  });
  if (!mail) return;

  const fail = async message => {
    logger.error('E-mail não enviado', { id: ref.id, message });
    await ref.update({ delivery: { state: 'ERROR', error: String(message).slice(0, 300), endTime: FieldValue.serverTimestamp() } });
  };

  const to = mail.to, subject = mail.message && mail.message.subject, text = mail.message && mail.message.text;
  if (typeof to !== 'string' || !/^[^ @]+@[^ @]+\.[^ @]+$/.test(to) || typeof subject !== 'string' || typeof text !== 'string') {
    return fail('Documento de e-mail inválido (to, message.subject e message.text são obrigatórios).');
  }

  try {
    // Carregado só aqui, para não pesar na inicialização das outras functions.
    const nodemailer = require('nodemailer');
    const transport = nodemailer.createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true,
      auth: { user: SENDER, pass: GMAIL_APP_PASSWORD.value() }
    });
    const info = await transport.sendMail({ from: FROM, to, subject, text });
    await ref.update({ delivery: { state: 'SUCCESS', messageId: info.messageId || '', accepted: info.accepted || [], endTime: FieldValue.serverTimestamp() } });
  } catch (error) {
    await fail(error && error.message || error);
  }
});
