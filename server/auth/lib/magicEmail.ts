import { esc, MAGIC_TTL_MS } from './http'

const DOMAIN = 'maodeofertas.com.br'
const SITE_URL = `https://${DOMAIN}`
const CONTACT = `contato@${DOMAIN}`
const SUBJECT = 'Seu link de acesso à Mão de Ofertas'
const BUTTON_LABEL = 'Entrar na Mão de Ofertas'

export function renderMagicLinkEmail(link: string): { subject: string; html: string; text: string } {
  const safeLink = esc(link)
  const greeting = 'Oi,'
  const intro = 'Aqui está o seu link para entrar na Mão de Ofertas.'
  const expiry = `O link vale por ${MAGIC_TTL_MS / 60_000} minutos e só funciona uma vez.`
  const fallback = 'Se o botão não abrir, copie e cole este link no navegador:'
  const ignore = 'Se não foi você, pode ignorar este e-mail.'

  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light only">
  <title>${SUBJECT}</title>
</head>
<body bgcolor="#f4f4f5" style="margin:0;padding:0;background-color:#f4f4f5;">
  <div aria-hidden="true" style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;">${expiry}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f4f5" style="background-color:#f4f4f5;">
    <tr>
      <td align="center" style="padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#0a0a0a;">
        <!--[if mso]><table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:480px;table-layout:fixed;background-color:#ffffff;border:1px solid #e4e4e7;border-radius:16px;">
          <tr>
            <td style="padding:20px 24px 16px;border-bottom:1px solid #e4e4e7;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td valign="middle" style="padding-right:10px;">
                    <img src="${SITE_URL}/email-logo.png" alt="Mão de Ofertas" width="56" height="56" style="display:block;width:56px;height:56px;border:0;font-size:12px;color:#0a0a0a;">
                  </td>
                  <td valign="middle" style="font-size:20px;line-height:24px;font-weight:bold;color:#0a0a0a;">Mão de Ofertas</td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 24px 24px;font-size:16px;line-height:24px;color:#0a0a0a;">
              <p style="margin:0 0 8px;">${greeting}</p>
              <p style="margin:0 0 20px;">${intro}</p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td align="center" bgcolor="#0a0a0a" style="background-color:#0a0a0a;border-radius:8px;">
                    <a href="${safeLink}" style="display:block;padding:13px 16px;border:1px solid #0a0a0a;border-radius:8px;background-color:#0a0a0a;background-image:linear-gradient(#0a0a0a,#0a0a0a);color:#ffffff !important;font-size:16px;line-height:20px;font-weight:bold;text-align:center;text-decoration:none;">${BUTTON_LABEL}</a>
                  </td>
                </tr>
              </table>
              <p style="margin:16px 0 20px;font-size:13px;line-height:19px;color:#52525b;">
                ${fallback}<br>
                <a href="${safeLink}" style="color:#27272a;text-decoration:underline;word-break:break-all;word-wrap:break-word;">${safeLink}</a>
              </p>
              <p style="margin:0 0 8px;font-size:14px;line-height:21px;color:#52525b;">${expiry}</p>
              <p style="margin:0;font-size:14px;line-height:21px;color:#52525b;">${ignore}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px;border-top:1px solid #e4e4e7;font-size:12px;line-height:18px;color:#52525b;">
              <a href="${SITE_URL}" style="color:#27272a;text-decoration:underline;">${DOMAIN}</a> · dúvidas: <a href="mailto:${CONTACT}" style="color:#27272a;text-decoration:underline;">${CONTACT}</a>
            </td>
          </tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`

  const text = `${greeting}

${intro}

${BUTTON_LABEL}:
${link}

${expiry}
${ignore}

${SITE_URL} · dúvidas: ${CONTACT}`

  return { subject: SUBJECT, html, text }
}
