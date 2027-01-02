import type { AccountMessages } from "../en/account.ts";

export const ptAccount = {
  languageBrowserDefault: "Padrão do navegador ({language})",
  languageFieldLabel: "Idioma do painel",
  languageHelper:
    "Altera apenas a sua interface pessoal do painel. Os e-mails para destinatários e as páginas públicas continuam usando o idioma configurado em cada organização.",
  languageSaveError:
    "O Mailquilt não conseguiu salvar o idioma da interface. Verifique sua conexão e tente novamente.",
  languageSavedBrowserDefaultToast: "Usando o idioma padrão do navegador",
  languageSavedToast: "Idioma da interface atualizado",
  languageSectionAbout:
    "Escolha o idioma da sua interface pessoal do painel do Mailquilt.",
  languageSectionTitle: "Idioma da interface",
  loadFailedTitle:
    "Não foi possível carregar as configurações de segurança da conta",
  loadingLabel: "Carregando segurança da conta",
  pageDescription:
    "Proteja sua conta com autenticação em dois fatores e gerencie os dispositivos conectados.",
  pageDescriptionHosted:
    "Proteja sua conta, gerencie dispositivos conectados e controle os e-mails de integração.",
  pageTitle: "Segurança da conta",
  tabEmails: "E-mails",
  tabSessions: "Sessões",
  tabSignInTwoFactor: "Acesso e 2FA",
} as const satisfies AccountMessages;
