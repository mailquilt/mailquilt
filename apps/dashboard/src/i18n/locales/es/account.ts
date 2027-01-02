import type { AccountMessages } from "../en/account.ts";

export const esAccount = {
  languageBrowserDefault: "Predeterminado del navegador ({language})",
  languageFieldLabel: "Idioma del panel",
  languageHelper:
    "Solo cambia tu interfaz personal del panel. Los correos para destinatarios y las páginas públicas siguen usando el idioma configurado en cada organización.",
  languageSaveError:
    "Mailquilt no pudo guardar tu idioma de interfaz. Comprueba tu conexión e inténtalo de nuevo.",
  languageSavedBrowserDefaultToast: "Usando el idioma del navegador",
  languageSavedToast: "Idioma de la interfaz actualizado",
  languageSectionAbout:
    "Elige el idioma de tu interfaz personal del panel de Mailquilt.",
  languageSectionTitle: "Idioma de la interfaz",
  loadFailedTitle:
    "No se pudo cargar la configuración de seguridad de la cuenta",
  loadingLabel: "Cargando seguridad de la cuenta",
  pageDescription:
    "Protege tu cuenta con autenticación en dos pasos y administra los dispositivos conectados.",
  pageDescriptionHosted:
    "Protege tu cuenta, administra los dispositivos conectados y controla los correos de bienvenida.",
  pageTitle: "Seguridad de la cuenta",
  tabEmails: "Correos",
  tabSessions: "Sesiones",
  tabSignInTwoFactor: "Acceso y 2FA",
} as const satisfies AccountMessages;
