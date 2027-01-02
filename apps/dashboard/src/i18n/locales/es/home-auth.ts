import type { HomeAuthMessages } from "../en/home-auth.ts";

export const esHomeAuth = {
  accountActiveSessionsEmptyDescription:
    "No se encontraron sesiones activas para tu cuenta.",
  accountActiveSessionsEmptyTitle: "Sin sesiones activas",
  accountActiveSessionsHeading: "Sesiones activas",
  accountActiveSessionsIntro: "Dispositivos conectados actualmente a {email}.",
  accountActiveSessionsLoadFailed: "No se pudieron cargar las sesiones activas",
  accountActiveSessionsLoading: "Cargando sesiones activas",
  accountAuthAppActive: "App de autenticación activa",
  accountAuthAppQrAria: "Código QR de la app de autenticación",
  accountAuthAppScanAbout:
    "Escanea el código QR con tu app de autenticación e introduce el código de 6 dígitos para confirmar.",
  accountAuthAppTitle: "App de autenticación",
  accountBackupCodesCopiedToast: "Códigos de respaldo copiados",
  accountBackupCodesCopyButton: "Copiar códigos",
  accountBackupCodesCopyFallbackDesc: "Copia los códigos manualmente.",
  accountBackupCodesDownloadDone: "Ya guardé estos códigos",
  accountBackupCodesHeading:
    "Códigos de respaldo. Guárdalos ahora, no se volverán a mostrar.",
  accountBackupCodesRegenAction: "Generar nuevos códigos",
  accountBackupCodesRegenActionName: "Regenerar códigos de respaldo",
  accountBackupCodesRegenButton: "Regenerar códigos",
  accountBackupCodesRegenDescription:
    "Generar nuevos códigos invalida todos los códigos anteriores sin usar.",
  accountBackupCodesRegenTitle: "Regenerar códigos de respaldo",
  accountBackupCodesRegenToast: "Nuevos códigos de respaldo generados",
  accountClipboardErrorTitle: "No se pudo acceder al portapapeles",
  accountCurrentPasswordLabel: "Contraseña actual",
  accountCurrentSession: "Sesión actual",
  accountDeviceBrowserFallback: "Navegador",
  accountDeviceOsUnknown: "SO desconocido",
  accountDeviceUnknown: "Dispositivo desconocido",
  accountDisableTwoFactorAction: "Desactivar 2FA",
  accountDisableTwoFactorActionName: "Desactivar autenticación en dos pasos",
  accountDisableTwoFactorDescription:
    "Tu cuenta solo requerirá contraseña o enlace mágico para iniciar sesión. Los propietarios de la organización reciben un aviso al desactivar la 2FA.",
  accountDisableTwoFactorTitle: "Desactivar autenticación en dos pasos",
  accountDisableTwoFactorToast: "Autenticación en dos pasos desactivada",
  accountEnableTwoFactorAbout:
    "Protege tu cuenta con una app de autenticación como 1Password, Contraseñas de Apple o Google Authenticator.",
  accountEnableTwoFactorButton: "Configurar app",
  accountEnableTwoFactorBusy: "Iniciando configuración…",
  accountEnableTwoFactorIntro:
    "Confirma tu contraseña actual para generar un código QR y códigos de respaldo. La 2FA requiere una contraseña de cuenta y no está disponible para cuentas creadas solo con Google, GitHub o enlace mágico.",
  accountEnableTwoFactorToast: "Autenticación en dos pasos activada",
  accountLastActiveAt: "Última actividad {when}",
  accountManualSetupKeyCopyFallbackDesc: "Copia la clave manualmente.",
  accountManualSetupKeyCopiedToast: "Clave de configuración copiada",
  accountManualSetupKeyLabel: "Clave de configuración manual",
  accountOnboardingEmailsAbout:
    "Elige si Mailquilt Cloud envía correos de bienvenida, seguimientos de configuración para propietarios y administradores, y recordatorios de fin de prueba. Las alertas de seguridad y avisos de facturación siempre llegan.",
  accountOnboardingEmailsDescription:
    "Incluye correos de bienvenida, seguimientos a las 24–48 horas cuando falta un proveedor o dominio, y recordatorios 3–5 días y 1–2 días antes de que termine tu prueba.",
  accountOnboardingEmailsLoadFailed:
    "Mailquilt no pudo cargar tus preferencias de correo",
  accountOnboardingEmailsSaveError:
    "Mailquilt no pudo guardar tu preferencia de correo. Inténtalo de nuevo.",
  accountOnboardingEmailsTitle: "Correos de bienvenida",
  accountOnboardingEmailsToggleLabel: "Recibir correos de bienvenida",
  accountOnboardingEmailsTurnedOffToast: "Correos de bienvenida desactivados",
  accountOnboardingEmailsTurnedOnToast: "Correos de bienvenida activados",
  accountReloadAndReturn: "Recargar y volver",
  accountReturnToOrg: "Volver a la organización",
  accountReturnToOrgBusy: "Confirmando sesión…",
  accountRevokeDeviceAria: "Revocar {device}",
  accountRevokeOtherSessionsAction: "Revocar otras sesiones",
  accountRevokeOtherSessionsDescription:
    "Todos los demás dispositivos conectados a {email} cerrarán sesión al instante. Tu sesión actual seguirá activa.",
  accountRevokeOtherSessionsTitle: "Revocar otras sesiones",
  accountRevokeOtherSessionsToast: "Todas las demás sesiones revocadas",
  accountRevokeSessionError:
    "Mailquilt no pudo revocar esa sesión. Comprueba tu conexión e inténtalo de nuevo.",
  accountRevokeSessionToast: "Sesión revocada",
  accountRevokingBusy: "Revocando…",
  accountRevokingDeviceAria: "Revocando {device}",
  accountSessionSyncFailedBanner:
    "La 2FA está activada, pero Mailquilt no pudo actualizar tu sesión.",
  accountSessionSyncRetry: "Reintentar actualización",
  accountSessionSyncRetryBusy: "Actualizando sesión…",
  accountSignedInAt: "Inicio de sesión {when}",
  accountTwoFactorEnabledAbout:
    "Tu cuenta requiere un código de 6 dígitos o un código de respaldo cada vez que inicias sesión.",
  accountTwoFactorTitle: "Autenticación en dos pasos",
  accountUnknownIp: "IP desconocida",
  accountVerifyAndEnable: "Verificar y activar",
  authAlreadyHaveAccount: "¿Ya tienes cuenta?",
  authAlreadyVerified: "¿Ya verificaste tu correo?",
  authBackToSignIn: "Volver a iniciar sesión",
  authBackupCodeLabel: "Código de respaldo",
  authBackupCodeRequired: "Introduce uno de tus códigos de respaldo.",
  authCallbackAccessDenied:
    "Se canceló el inicio de sesión. Inténtalo de nuevo cuando quieras.",
  authCallbackAccountAlreadyLinked:
    "Esa cuenta externa ya está vinculada a otra cuenta de Mailquilt.",
  authCallbackAccountNotLinked:
    "Mailquilt no pudo vincular esa cuenta externa. Verifica tu correo o inicia sesión con correo primero.",
  authCallbackEmailDoesNotMatch:
    "El correo de tu proveedor externo no coincide con esta cuenta.",
  authCallbackEmailNotFound:
    "Tu proveedor externo no compartió una dirección de correo. Prueba otro método.",
  authCallbackEmailNotVerified:
    "Tu cuenta externa debe tener un correo verificado para iniciar sesión.",
  authCallbackExpiredToken:
    "Ese enlace de acceso ha caducado. Solicita un nuevo enlace para entrar.",
  authCallbackFailedTryAgain:
    "No se pudo completar el inicio de sesión. Inténtalo de nuevo.",
  authCallbackFailedTrySignInAgain:
    "No se pudo completar el inicio de sesión. Intenta entrar de nuevo.",
  authCallbackInternalError:
    "Algo salió mal al iniciar sesión. Inténtalo de nuevo.",
  authCallbackInvalidToken:
    "Ese enlace de acceso no es válido o ya se usó. Solicita un nuevo enlace.",
  authCallbackProviderNotFound:
    "Ese proveedor de acceso no está disponible en este Mailquilt.",
  authCallbackSessionExpired:
    "Tu sesión de acceso caducó. Intenta iniciar sesión de nuevo.",
  authCallbackSignUpClosed:
    "El registro es solo por invitación en este Mailquilt. Pide una invitación al administrador.",
  authCallbackUnableToGetUserInfo:
    "Mailquilt no pudo leer tu perfil del proveedor externo. Inténtalo de nuevo.",
  authCallbackUnableToLinkAccount:
    "Mailquilt no pudo vincular esa cuenta externa. Prueba iniciando sesión con correo.",
  authCaptchaLabel: "Verificación humana",
  authCaptchaLoadFailed: "No se pudo cargar la verificación humana.",
  authCaptchaRequired: "Completa la verificación e inténtalo de nuevo.",
  authCheckEmailHeading: "Revisa tu correo",
  authCheckEmailSpamNote:
    "¿No llega tras un minuto? Revisa las carpetas de spam y promociones.",
  authCheckInboxDescriptionAfterEmail:
    ". Ábrelo para terminar de crear tu cuenta. El enlace funciona durante una hora.",
  authCheckInboxDescriptionBeforeEmail: "Enviamos un enlace a ",
  authCheckInboxDescriptionNoEmail:
    "Abre el enlace que enviamos para terminar tu cuenta. ¿No llegó? Introduce tu correo para recibir uno nuevo.",
  authCheckInboxHeading: "Revisa tu bandeja de entrada",
  authCheckInboxSpamPrefix:
    "¿No llega tras un minuto? Revisa spam y promociones, o ",
  authCheckInboxUseDifferentAddress: "usa otra dirección",
  authCreateAccountButton: "Crear cuenta",
  authCreateAccountLink: "Crear una cuenta",
  authCreatingAccountBusy: "Creando cuenta…",
  authEmailLabel: "Correo electrónico",
  authEmailSignInLinkInstead: "Enviarme un enlace de acceso por correo",
  authEmailVerifiedDescription: "Tu dirección de correo está confirmada.",
  authEmailVerifiedTitle: "Correo verificado",
  authErrorCaptchaFailed: "Completa la verificación e inténtalo de nuevo.",
  authErrorExpiredToken:
    "Este enlace ha caducado. Solicita uno nuevo para continuar.",
  authErrorFallback: "Algo salió mal. Inténtalo de nuevo.",
  authErrorInvalidCode:
    "Ese código de verificación no coincide. Revísalo e inténtalo de nuevo.",
  authErrorInvalidCredentials: "El correo o la contraseña son incorrectos.",
  authErrorInvalidPassword: "Tu contraseña es incorrecta.",
  authErrorInvalidToken:
    "Este enlace no funciona. Solicita uno nuevo para continuar.",
  authErrorInvalidTwoFactorCookie:
    "Tu ventana de verificación caducó. Inicia sesión de nuevo para continuar.",
  authErrorPasswordCompromised:
    "Esta contraseña apareció en una filtración de datos. Elige otra contraseña.",
  authErrorPasswordNotSet:
    "Esta cuenta no tiene contraseña porque se creó con un proveedor externo o enlace mágico. La 2FA requiere actualmente una cuenta con contraseña.",
  authErrorPasswordTooLong:
    "Usa una contraseña de como máximo {max} caracteres.",
  authErrorPasswordTooShort: "Usa una contraseña de al menos {min} caracteres.",
  authErrorRateLimited: "Demasiados intentos. Inténtalo más tarde.",
  authErrorRecentSignInRequired:
    "Esta acción requiere haber iniciado sesión en los últimos {minutes} minutos. Confirma tu sesión para continuar.",
  authErrorSessionExpired:
    "Se cerró tu sesión. Inicia sesión de nuevo para continuar.",
  authErrorSignUpClosed:
    "El registro acaba de cerrarse en este Mailquilt. Pide acceso a quien lo administra.",
  authErrorTooManyInvalidCodes:
    "Demasiados códigos incorrectos. Inicia sesión de nuevo para pedir otro.",
  authErrorUnreachable:
    "No se pudo conectar con Mailquilt. Comprueba tu conexión e inténtalo de nuevo.",
  authForgotPasswordDescription:
    "Introduce el correo de tu cuenta y te enviaremos un enlace para elegir una nueva contraseña.",
  authForgotPasswordHeading: "Restablece tu contraseña",
  authForgotPasswordLink: "¿Olvidaste tu contraseña?",
  authForgotPasswordResend: "Reenviar enlace",
  authForgotPasswordResendIn: "Reenviar enlace en {seconds}s",
  authForgotPasswordResendStatus:
    "Enviamos otro enlace si existe una cuenta para {email}.",
  authForgotPasswordSentAfterEmail:
    ", enviamos un enlace para restablecer tu contraseña. Funciona durante una hora.",
  authForgotPasswordSentBeforeEmail: "Si existe una cuenta para ",
  authForgotPasswordSubmit: "Enviar enlace",
  authForgotPasswordTryDifferentEmail: "Probar otro correo",
  authForgotPasswordUnavailableDescription:
    "Este Mailquilt aún no tiene configurados los correos de cuenta, así que no puede enviar enlaces de restablecimiento. Pide ayuda a tu administrador.",
  authForgotPasswordUnavailableHeading:
    "El restablecimiento no está configurado",
  authLinkDoesNotWorkDescription:
    "Puede haberse copiado solo en parte. Introduce tu correo y enviaremos un enlace nuevo.",
  authLinkDoesNotWorkHeading: "Este enlace no funciona",
  authLinkExpiredDescription:
    "Los enlaces de verificación funcionan durante una hora. Introduce tu correo y enviaremos uno nuevo.",
  authLinkExpiredHeading: "Este enlace ha caducado",
  authMagicLinkSendAnother: "Enviar otro enlace",
  authMagicLinkSendButton: "Enviar enlace de acceso",
  authMagicLinkSentDescription:
    "Abre el enlace en tu correo para entrar. Caduca en 5 minutos.",
  authMagicLinkSentTitle: "Enviamos un enlace de acceso a {email}.",
  authMagicLinkUsePasswordInstead: "Iniciar sesión con contraseña",
  authNewPasswordLabel: "Nueva contraseña",
  authNewToMailquilt: "¿Nuevo en Mailquilt?",
  authOpenInbox: "Abrir {inbox}",
  authPasswordHint: "De {min} a {max} caracteres.",
  authPasswordLabel: "Contraseña",
  authRecentSignInConfirmAction: "Confirmar sesión",
  authRecentSignInConfirmed:
    "Sesión confirmada. Ya puedes reintentar tu acción.",
  authRecentSignInNeededPrefix:
    "Inicio de sesión reciente necesario. {requirement}",
  authRecentSignInRequiredGeneric:
    "Requiere haber iniciado sesión en los últimos {minutes} minutos.",
  authRecentSignInRequiredWithAction:
    "{action} requiere haber iniciado sesión en los últimos {minutes} minutos.",
  authRememberedPassword: "¿Recordaste tu contraseña?",
  authResetLinkExpiredAskAdmin:
    "Los enlaces de restablecimiento duran una hora y son de un solo uso. Pide ayuda a tu administrador.",
  authResetLinkExpiredRequestNew:
    "Los enlaces de restablecimiento duran una hora y son de un solo uso. Solicita un enlace nuevo para elegir otra contraseña.",
  authResetLinkInvalidAskAdmin:
    "Este enlace de restablecimiento pudo haber caducado, ya haberse usado o haberse copiado solo en parte. Pide ayuda a tu administrador.",
  authResetLinkInvalidRequestNew:
    "Este enlace de restablecimiento pudo haber caducado, ya haberse usado o haberse copiado solo en parte. Solicita un enlace nuevo para elegir otra contraseña.",
  authResetLinkRequestNewButton: "Solicitar un nuevo enlace",
  authResetPasswordBusy: "Restableciendo contraseña…",
  authResetPasswordButton: "Restablecer contraseña",
  authResetPasswordDescription:
    "Guardar una nueva contraseña cierra todas las sesiones activas.",
  authResetPasswordHeading: "Elige una nueva contraseña",
  authResetPasswordUpdatedDescription:
    "Tu nueva contraseña se guardó y tus sesiones anteriores se cerraron. Inicia sesión con tu nueva contraseña.",
  authResetPasswordUpdatedHeading: "Contraseña actualizada",
  authSendLinkBusy: "Enviando enlace…",
  authSendVerificationLinkButton: "Enviar nuevo enlace",
  authSendVerificationLinkError:
    "No se pudo enviar el enlace. Espera un minuto e inténtalo de nuevo.",
  authSendVerificationLinkSent: "Enviamos un nuevo enlace a {email}.",
  authSendingBusy: "Enviando…",
  authShowFieldAria: "Mostrar {field}",
  authSignInButton: "Iniciar sesión",
  authSignInDescriptionDefault: "Retoma tus campañas donde las dejaste.",
  authSignInDescriptionInvitation:
    "Inicia sesión con el correo al que se envió tu invitación.",
  authSignInDescriptionJustSetUp:
    "Tu cuenta de administrador está lista. Inicia sesión para continuar.",
  authSignInDescriptionTwoFactor:
    "Confirma que eres tú para terminar de iniciar sesión.",
  authSignInDescriptionVerified:
    "Inicia sesión para configurar tu organización y empezar a enviar.",
  authSignInHeading: "Iniciar sesión",
  authSignInTwoFactorHeading: "Verificación en dos pasos",
  authSignUpClosedDescription:
    "Este Mailquilt es solo por invitación. Pide acceso a quien lo administra.",
  authSignUpClosedHeading: "El registro está cerrado",
  authSignUpDescriptionHosted:
    "Empieza tu prueba gratuita de 14 días. Sin tarjeta, hasta 10 000 correos y 2 organizaciones.",
  authSignUpDescriptionSelfHosted:
    "Lleva un minuto. Confirmarás tu correo electrónico para terminar.",
  authSignUpHeading: "Crea tu cuenta",
  authSignUpStartTrialButton: "Empezar prueba gratis de 14 días",
  authSigningInBusy: "Iniciando sesión…",
  authSocialContinueWith: "Continuar con {provider}",
  authSocialContinuingBusy: "Continuando…",
  authSocialDivider: "o con correo",
  authStepUpCheckingMethods: "Comprobando métodos de acceso…",
  authStepUpConfirmAction: "Confirmar sesión",
  authStepUpConfirmBusy: "Confirmando…",
  authStepUpConfirmPasswordTitle: "Confirma tu contraseña",
  authStepUpConfirmSignInTitle: "Confirma tu inicio de sesión",
  authStepUpConfirmedDescription:
    "Puedes continuar durante los próximos {minutes} minutos.",
  authStepUpConfirmedTitle: "Sesión confirmada",
  authStepUpDefaultAction: "Esta acción",
  authStepUpDefaultTarget: "esta página",
  authStepUpErrorFallback:
    "No se pudo confirmar tu contraseña. Comprueba tu conexión e inténtalo de nuevo.",
  authStepUpErrorInvalidPassword:
    "Contraseña incorrecta. Inténtalo de nuevo o entra de otra forma.",
  authStepUpErrorRateLimited:
    "Demasiados intentos. Inténtalo más tarde o entra de otra forma.",
  authStepUpErrorSignInRequired:
    "Tu sesión ha finalizado. Inicia sesión de nuevo para continuar.",
  authStepUpForgotLink: "¿La olvidaste? Entra de otra forma",
  authStepUpInOrg: " en {organization}",
  authStepUpPasswordMaxLength: "Usa como máximo {max} caracteres.",
  authStepUpPasswordRequired: "Introduce tu contraseña.",
  authStepUpPasswordlessGeneric:
    "Tu cuenta inicia sesión sin contraseña. Cierra sesión y vuelve a entrar para regresar directamente a {target}.",
  authStepUpPasswordlessGitHub:
    "Tu cuenta inicia sesión con GitHub. Cierra sesión y vuelve a entrar para regresar directamente a {target}.",
  authStepUpPasswordlessGoogle:
    "Tu cuenta inicia sesión con Google. Cierra sesión y vuelve a entrar para regresar directamente a {target}.",
  authStepUpPasswordlessTwoFactor:
    "Tu cuenta usa autenticación en dos pasos. Cierra sesión y vuelve a entrar con tu app para regresar directamente a {target}.",
  authStepUpRetryingBusy: "Reintentando…",
  authStepUpSessionRefreshError:
    "Se confirmó tu contraseña, pero Mailquilt no pudo actualizar tu sesión. Recarga la página o inténtalo de nuevo.",
  authStepUpSignOutAction: "Cerrar sesión y volver aquí",
  authStepUpSignOutBusy: "Cerrando sesión…",
  authStepUpSignOutError:
    "No se pudo cerrar sesión. Comprueba tu conexión e inténtalo de nuevo.",
  authStepUpStatusError:
    "No se pudieron comprobar tus métodos de acceso. Inténtalo de nuevo o cierra sesión y vuelve aquí.",
  authTotpCodeFormat: "Introduce un código de verificación de 6 dígitos.",
  authTotpCodeRequired: "Introduce el código de 6 dígitos de tu app.",
  authTwoFactorBackupPrompt:
    "Introduce uno de tus códigos de respaldo sin usar para terminar de entrar.",
  authTwoFactorTotpPrompt:
    "Introduce el código de 6 dígitos de tu app de autenticación para terminar de entrar.",
  authTwoFactorUseAppCode: "Usar código de la app",
  authTwoFactorUseBackupCode: "Usar código de respaldo",
  authVerificationCodeLabel: "Código de verificación",
  authVerifyButton: "Verificar",
  authVerifyEmailFirstDescription:
    "Abre el enlace que te enviamos por correo para completar el registro.",
  authVerifyEmailFirstTitle: "Verifica primero tu dirección de correo",
  authVerifyingBusy: "Verificando…",
  authVerificationResendIn: "{label} en {seconds}s",
  authYourNameLabel: "Tu nombre",
  homeActiveKeyMany: "{count} claves activas",
  homeActiveKeyOne: "{count} clave activa",
  homeAddPostalAddress: "Añadir dirección postal",
  homeAddSendingDomain: "Añadir dominio",
  homeAgoDays: "hace {count} d",
  homeAgoHours: "hace {count} h",
  homeAgoMinutes: "hace {count} min",
  homeApiAccessHeading: "Acceso API",
  homeApiKeysButton: "Claves API",
  homeApiKeysLoadFailed: "No se pudieron cargar las claves API ahora mismo.",
  homeApiKeysNone: "Aún no hay claves API activas.",
  homeAudienceLabel: "Audiencia",
  homeAudienceWithSuppressed: "{lists}, {suppressed} suprimidos",
  homeCampaignCountMany: "{count} campañas",
  homeCampaignCountOne: "{count} campaña",
  homeCampaignDescription:
    "Audiencia, envíos recientes y configuración de envío.",
  homeCampaignRowPrepared: "preparados",
  homeCampaignRowPreparing: "Preparando…",
  homeCampaignRowSentRate: "{rate} enviados",
  homeCampaignStatusCancelled: "Cancelada",
  homeCampaignStatusPaused: "Pausada",
  homeCampaignStatusPreparing: "Preparando",
  homeCampaignStatusSending: "Enviando",
  homeCampaignSublineActive: "{status}, {when}",
  homeCampaignSublineActiveProvider: "{status}, {when}, {provider}",
  homeCampaignSublineDraft: "Borrador, {day}",
  homeCampaignSublineDraftList: "Borrador, {day}, {list}",
  homeCampaignSublineScheduled: "Programada, {day} a las {time}",
  homeCampaignSublineScheduledList: "Programada, {day} a las {time}, {list}",
  homeCampaignSublineSent: "Enviada {day}",
  homeCampaignSublineSentProvider: "Enviada {day}, {provider}",
  homeConnectProvider: "Conectar proveedor",
  homeCreateApiKey: "Crear clave API",
  homeDefaultChip: "Predeterminado",
  homeDefaultChipCampaigns: "Predet. campañas",
  homeDefaultChipTransactional: "Predet. transaccional",
  homeDeliveredAcross: "{rate} en {campaigns}",
  homeDeliveryRateLabel: "Tasa de entrega",
  homeDescriptionTransactional:
    "Envíos API, tasa de entrega y configuración de envío.",
  homeDomainAllPassing: "Todos los dominios correctos",
  homeDomainBannerManyDescription:
    "Las campañas de dominios con errores de DKIM o DMARC quedan retenidas hasta corregir el DNS.",
  homeDomainBannerManyTitle: "{count} dominios de envío necesitan ajustes DNS",
  homeDomainBannerNoneDescriptionManage:
    "Añade y verifica un dominio de envío con registros DKIM y DMARC válidos para enviar campañas.",
  homeDomainBannerNoneDescriptionMember:
    "Pide a un administrador o propietario que añada y verifique un dominio de envío antes de enviar campañas.",
  homeDomainBannerNoneTitle: "Ningún dominio de envío añadido",
  homeDomainBannerSingleDescriptionAfter: " puedan enviarse.",
  homeDomainBannerSingleDescriptionBefore:
    "Corrige {failing} para que las campañas desde ",
  homeDomainBannerSingleFallbackFailing: "sus registros DKIM y DMARC",
  homeDomainBannerSingleTitleSuffix: " necesita ajustes DNS",
  homeDomainNeedsFixesMany: "{count} dominios necesitan ajustes DNS",
  homeDomainNeedsFixesOne: "{count} dominio necesita ajustes DNS",
  homeDomainNoneAdded: "Sin dominios añadidos",
  homeDomainUncheckedMany: "{count} dominios sin verificar",
  homeDomainUncheckedOne: "{count} dominio sin verificar",
  homeDomainsLink: "Dominios",
  homeDraftsDetailEmpty: "Sin borradores pendientes",
  homeDraftsDetailReady: "Listo para editar o enviar",
  homeDraftsLabel: "Borradores",
  homeEmailsSentLabel: "Correos enviados",
  homeFailedDetail: "Rebotes y descartes",
  homeFailedLabel: "Fallidos",
  homeFixDnsRecords: "Corregir DNS",
  homeImportCsv: "Importar CSV",
  homeJustNow: "Ahora mismo",
  homeKeyNeverUsed: "Sin usar",
  homeKeyUsedAgo: "Usada {when}",
  homeLast30Days: "Últimos 30 días",
  homeLatest50In30d: "Últimos 50 en 30 d",
  homeListCountMany: "{count} listas",
  homeListCountOne: "{count} lista",
  homeListsEmpty: "Aún no hay listas.",
  homeListsHeading: "Listas",
  homeLoadFailedTitle: "No se pudo cargar tu resumen",
  homeLoadingLabel: "Cargando tu resumen",
  homeManageLink: "Administrar",
  homeMissingPostalDescriptionManage:
    "Añade la dirección postal de tu organización. No se pueden enviar campañas sin ella.",
  homeMissingPostalDescriptionMember:
    "Pide a un administrador o propietario que añada una dirección postal antes de enviar campañas.",
  homeMissingPostalTitle: "Dirección postal requerida antes de enviar",
  homeMissingProviderDescriptionManage:
    "Conecta un proveedor de envío para poder enviar campañas y correos de prueba.",
  homeMissingProviderDescriptionMember:
    "Pide a un administrador o propietario que conecte un proveedor antes de enviar campañas.",
  homeMissingProviderTitle: "Ningún proveedor conectado",
  homeNewCampaign: "Nueva campaña",
  homeNextScheduledLabel: "Próximo envío",
  homeNoCampaignsYet: "Aún no hay campañas.",
  homeNoSendsYet: "Sin envíos aún",
  homeNoTransactionalYet: "Aún no hay mensajes transaccionales.",
  homeOpenDraft: "Abrir borrador",
  homeOverviewTitleDetail: "Resumen",
  homeRatePerMinute: "{rate} / min, ",
  homeRecentCampaignsHeading: "Campañas recientes",
  homeRecentTransactionalHeading: "Transaccionales recientes",
  homeSendTestEmail: "Enviar prueba",
  homeSendingDomainsLabel: "Dominios de envío",
  homeSendingSetupEmpty: "Aún no hay proveedor ni dominios configurados.",
  homeSendingSetupHeading: "Configuración de envío",
  homeSent30dLabel: "Enviados (30 d)",
  homeSentRecentLabel: "Enviados (recientes)",
  homeTransactionalScheduledAt: "{day} a las {time}",
  homeTransactionalStatusBounced: "Rebotado",
  homeTransactionalStatusCancelled: "Cancelado",
  homeTransactionalStatusDelivered: "Entregado",
  homeTransactionalStatusFailed: "Fallido",
  homeTransactionalStatusQueued: "En cola",
  homeTransactionalStatusSandbox: "Sandbox",
  homeTransactionalStatusScheduled: "Programado",
  homeTransactionalStatusSending: "Enviando",
  homeViaHttpApi: "Vía API HTTP",
  homeViewAllCount: "Ver todo ({count})",
  homeViewAllMessages: "Ver todos los mensajes",
  homeWhatsNextAutomationsDesc:
    "Envía un correo de bienvenida cuando alguien se una.",
  homeWhatsNextAutomationsTitle: "Configurar una automatización",
  homeWhatsNextDismissAria: "Ocultar próximos pasos",
  homeWhatsNextHeading: "Próximos pasos",
  homeWhatsNextMembersDesc:
    "Comparte borradores, informes y configuración de dominios.",
  homeWhatsNextMembersTitle: "Invitar a un compañero",
  homeWhatsNextSubheading: "Pasos opcionales tras tu primer envío",
  homeWhatsNextTrackingDesc: "Registra aperturas y clics en tu subdominio.",
  homeWhatsNextTrackingTitle: "Añadir dominio de seguimiento",
  layoutAuthCostCaption:
    "Enviado con tu propio Amazon SES a su precio de lista de $0.10 por cada 1,000 correos. Mailquilt nunca cobra por contacto.",
  layoutAuthCostLine1: "12,480 contactos.",
  layoutAuthCostLine2: "Una campaña.",
  layoutAuthCostLine3: "$1.25 para enviarla.",
  layoutAuthHostedCaption:
    "Campañas, automatizaciones y API transaccional con Amazon SES, Lettermint (UE), Postmark, Mailgun, SendGrid o SMTP. Cero recargo por envío.",
  layoutAuthHostedLine1: "Suscriptores ilimitados.",
  layoutAuthHostedLine2: "Una cuota mensual fija.",
  layoutAuthHostedLine3: "$19/mes en Starter.",
  layoutAuthOpenSourcePrefix: "Mailquilt es código abierto. ",
  layoutAuthReadCodeOnGitHub: "Ver el código en GitHub",
  layoutCommandPaletteAnnounceAvailable: "{count} comandos disponibles",
  layoutCommandPaletteAnnounceNoMatches: "Sin resultados para {query}",
  layoutCommandPaletteAnnounceResultMany: "{count} resultados para {query}",
  layoutCommandPaletteAnnounceResultOne: "{count} resultado para {query}",
  layoutCommandPaletteAnnounceSearching:
    "Buscando campañas, listas, plantillas y contactos",
  layoutCommandPaletteClearSearch: "Limpiar búsqueda",
  layoutCommandPaletteCloseDesktopAria: "Cerrar paleta de comandos",
  layoutCommandPaletteCloseMobileAria: "Cerrar búsqueda",
  layoutCommandPaletteCurrent: "Actual",
  layoutCommandPaletteDescription:
    "Busca campañas, contactos, listas, plantillas, navegación y acciones rápidas.",
  layoutCommandPaletteFailedMany:
    "No se pudo buscar en {leading} ni {trailing} ahora mismo.",
  layoutCommandPaletteFailedOne: "No se pudo buscar en {resource} ahora mismo.",
  layoutCommandPaletteFooterNavigate: "Navegar",
  layoutCommandPaletteFooterOpen: "Abrir",
  layoutCommandPaletteFooterShortcuts: "Atajos",
  layoutCommandPaletteGroupNavigate: "Navegar",
  layoutCommandPaletteGroupQuickActions: "Acciones rápidas",
  layoutCommandPaletteGroupSwitchOrg: "Cambiar organización",
  layoutCommandPaletteImportContacts: "Importar contactos",
  layoutCommandPaletteInputAria: "Buscar comandos y espacio de trabajo",
  layoutCommandPaletteInputPlaceholder:
    "Buscar campañas, contactos, listas, plantillas o acciones...",
  layoutCommandPaletteListSubscribed: "{count} suscritos",
  layoutCommandPaletteNewAutomation: "Nueva automatización",
  layoutCommandPaletteNewTemplate: "Nueva plantilla",
  layoutCommandPaletteNoMatchesHint:
    "Comprueba la ortografía o busca por asunto, nombre de lista o dirección de correo.",
  layoutCommandPaletteNoMatchesTitle: "Sin resultados para “{query}”",
  layoutCommandPaletteResourceCampaigns: "campañas",
  layoutCommandPaletteResourceContacts: "contactos",
  layoutCommandPaletteResourceLists: "listas",
  layoutCommandPaletteResourceTemplates: "plantillas",
  layoutCommandPaletteResultsAria: "Resultados de búsqueda",
  layoutCommandPaletteSearching:
    "Buscando campañas, listas, plantillas y contactos...",
  layoutCommandPaletteTitle: "Paleta de comandos",
  layoutCopyableOpen: "Abrir",
  layoutCrashAuthTitle: "Algo salió mal",
  layoutCrashCopyError: "Copiar error",
  layoutCrashCopyFailed: "No se pudo copiar. Selecciona el texto de arriba.",
  layoutCrashErrorDetails: "Detalles del error",
  layoutCrashPageTitle: "Esta página encontró un error",
  layoutCrashReload: "Recargar",
  layoutCrashReportLink: "repórtalo en GitHub",
  layoutCrashReportPrefix: "Si vuelve a ocurrir, ",
  layoutCrashWhatHappened:
    "Mailquilt encontró un error inesperado. Lo que guardaste está a salvo.",
  layoutDateRangeApply: "Aplicar",
  layoutDateRangeCloseAria: "Cerrar selector de fechas",
  layoutDateRangeCustom: "Rango personalizado",
  layoutDateRangeExceeded: "El rango no puede superar {maxDays} días",
  layoutDateRangeLabel: "Rango de fechas",
  layoutDateRangePresetLast30d: "Últimos 30 días",
  layoutDateRangePresetLast7d: "Últimos 7 días",
  layoutDateRangePresetLast90d: "Últimos 90 días",
  layoutDateRangePresetMtd: "Mes actual",
  layoutDateRangePresetQtd: "Trimestre actual",
  layoutDateRangePresetToday: "Hoy",
  layoutDateRangePresetYesterday: "Ayer",
  layoutDateRangeQuickRange: "Rango rápido",
  layoutDateRangeQuickRanges: "Rangos rápidos",
  layoutDateRangeSelectEnd: "Selecciona una fecha final ({timeZone})",
  layoutDateRangeSelectRange: "Selecciona un rango de fechas ({timeZone})",
  layoutDateRangeSummaryMany: "{range} ({count} días, {timeZone})",
  layoutDateRangeSummaryOne: "{range} ({count} día, {timeZone})",
  layoutDismissAria: "Descartar",
  layoutGoToMailquilt: "Ir a Mailquilt",
  layoutLegalAcceptableUse: "Uso aceptable",
  layoutLegalAnd: " y ",
  layoutLegalPrefix: "Al registrarte, aceptas nuestros ",
  layoutLegalPrivacy: "Privacidad",
  layoutLegalTerms: "Términos",
  layoutLoadFailedDefaultDescription:
    "Mailquilt no pudo conectar con su servidor. Comprueba tu conexión e inténtalo de nuevo.",
  layoutNotFoundDescription:
    "El enlace puede estar desactualizado o la dirección mal escrita.",
  layoutNotFoundTitle: "Esta página no existe",
  layoutOpensInNewTabSr: " (se abre en una nueva pestaña)",
  layoutPagerRange: "{from}–{to} de {total}",
  layoutPagerShowingCapped: "Mostrando {shown} de {total}",
  layoutPickerClearSearchAria: "Limpiar búsqueda de {label}",
  layoutPickerEmptyMessage: "Sin elementos coincidentes",
  layoutPickerItemPlural: "opciones",
  layoutPickerItemSingular: "opción",
  layoutPickerMatchAnnouncement: "{count} {item} coinciden",
  layoutPickerSearchAria: "Buscar {label}",
  layoutSelectionBarClearSr: " selección",
  layoutSelectionBarCount: "{count} seleccionados en esta página",
  layoutSessionCheckFailedDescriptionSignedIn:
    "Comprueba tu conexión e inténtalo de nuevo. No se ha cerrado tu sesión.",
  layoutSessionCheckFailedDescriptionSignedOut:
    "Comprueba tu conexión e inténtalo de nuevo.",
  layoutSessionCheckFailedTitle: "Mailquilt no pudo comprobar tu sesión",
  layoutShortcutsActionsHeading: "Acciones",
  layoutShortcutsCloseAria: "Cerrar atajos de teclado",
  layoutShortcutsCloseDialog: "Cerrar panel o diálogo",
  layoutShortcutsDescription:
    "Navega y crea desde cualquier lugar en Mailquilt.",
  layoutShortcutsFooterNote:
    "Los atajos se pausan automáticamente al escribir en un campo de texto.",
  layoutShortcutsGoToAutomations: "Ir a Automatizaciones",
  layoutShortcutsGoToCampaigns: "Ir a Campañas",
  layoutShortcutsGoToContacts: "Ir a Contactos",
  layoutShortcutsGoToHome: "Ir a Inicio",
  layoutShortcutsGoToLists: "Ir a Listas",
  layoutShortcutsGoToSettings: "Ir a Configuración",
  layoutShortcutsGoToTemplates: "Ir a Plantillas",
  layoutShortcutsNavigationHeading: "Navegación",
  layoutShortcutsNewCampaign: "Nueva campaña",
  layoutShortcutsOpenPalette: "Abrir paleta de comandos",
  layoutShortcutsShowSheet: "Mostrar atajos de teclado",
  layoutShortcutsTitle: "Atajos de teclado",
  layoutTryingAgainBusy: "Reintentando…",
  layoutUnsavedChangesDescription:
    "Tienes cambios sin guardar. Si sales ahora, perderás tus ediciones.",
  layoutUnsavedChangesLeave: "Salir de la página",
  layoutUnsavedChangesStay: "Quedarse",
  layoutUnsavedChangesTitle: "¿Salir sin guardar?",
  setupApiKeyCountMany: "{count} claves API",
  setupApiKeyCountOne: "{count} clave API",
  setupApiKeyCreatedSuffix: " creada(s). ",
  setupApiKeyMemberPrompt:
    "Pide a un administrador o propietario que cree una clave API en Configuración.",
  setupApiKeyReady: "Clave API lista. ",
  setupCopyDesktopDnsLabel: "Copiar enlace para terminar DNS en escritorio",
  setupCopyDesktopLinkLabel: "Copiar enlace para terminar en escritorio",
  setupCopyLinkErrorToast:
    "No se pudo copiar el enlace. Copia la URL de la página.",
  setupCopyLinkSuccessToast: "Enlace de configuración copiado",
  setupCreateCampaignButton: "Crear campaña",
  setupDomainAddButton: "Añadir tu dominio",
  setupDomainAddedManage:
    "está añadido y necesita que sus registros DNS sean válidos.",
  setupDomainAddedMember:
    "está añadido y necesita que un administrador o propietario verifique su DNS.",
  setupDomainManageLink: "Administrar en Dominios",
  setupDomainMemberPrompt:
    "Pide a un administrador o propietario que añada un dominio de envío.",
  setupDomainReadySuffix: " está listo para enviar. ",
  setupDomainSeeDnsButton: "Ver sus registros DNS",
  setupDomainViewLink: "Ver en Dominios",
  setupExploreStartersLink: "Explorar plantillas iniciales",
  setupFirstEmailConnectProviderFirst: "Conectar proveedor primero",
  setupFirstEmailDraftCreated: "Primer borrador creado. ",
  setupFirstEmailOpenStudio: "Abrir en Campaign Studio",
  setupFirstEmailTemplateCreated: "Primera plantilla creada. ",
  setupFirstEmailViewCampaigns: "Ver en Campañas",
  setupFirstEmailViewTemplates: "Ver en Plantillas",
  setupFirstSendCampaignDone: "Tu primera campaña está en marcha. ",
  setupFirstSendTransactionalDone:
    "Tu primer correo transaccional se ha enviado. ",
  setupFirstSendViewTransactional: "Ver en Transaccional",
  setupListLabelCampaigns:
    "Pasos hacia tu primera campaña, {completed} de {total} completados",
  setupListLabelTransactional:
    "Pasos hacia tu primer correo transaccional, {completed} de {total} completados",
  setupLoadFailedTitle: "No se pudo cargar tu configuración",
  setupManageApiKeysLink: "Administrar claves API",
  setupMigratingPrefix: "¿Migras desde otra herramienta? ",
  setupMigratingLink: "Importar supresiones",
  setupMigratingSuffix: " primero.",
  setupOpenTransactionalButton: "Abrir Transaccional",
  setupOrgReadyAfterName: " está lista y eres {role}.",
  setupPostalRequiredManagePrefix: "Requerido antes de enviar: ",
  setupPostalRequiredMember:
    "Requerido antes de enviar: pide a un administrador o propietario que añada una dirección postal en Configuración.",
  setupProviderConnectedSuffix: " está conectado. ",
  setupProviderManageLink: "Administrar en Proveedores",
  setupProviderMemberPrompt:
    "Pide a un administrador o propietario que conecte un proveedor de envío.",
  setupProviderViewLink: "Ver en Proveedores",
  setupRoleAdmin: "administrador",
  setupRoleMember: "miembro",
  setupRoleOwner: "propietario",
  setupStepActivateAboutAfterScope: " mientras se propaga el DNS.",
  setupStepActivateAboutBeforeScope: "Genera una clave con el permiso ",
  setupStepActivateTitle: "Crear una clave API",
  setupStepActivateYoullNeed:
    "un nombre de clave y el permiso transactional:send.",
  setupStepDomainAbout:
    "Gmail y Yahoo rechazan correos de dominios sin DKIM y DMARC válidos, por eso las campañas solo salen de un dominio verificado.",
  setupStepDomainTitle: "Verifica tu dominio de envío",
  setupStepDomainYoullNeed:
    "los selectores DKIM de tu proveedor y acceso al DNS de tu dominio.",
  setupStepFirstEmailAbout:
    "Abre un borrador inicial con tu kit de marca. Previsualiza escritorio, móvil y modo oscuro en Campaign Studio. Aún no hace falta lista, proveedor ni DNS.",
  setupStepFirstEmailAboutWithOrg:
    "Abre un borrador inicial ya estilizado con el kit de marca de {organization}. Previsualiza escritorio, móvil y modo oscuro en Campaign Studio. Aún no hace falta lista, proveedor ni DNS.",
  setupStepFirstEmailLaterNote: "Sin lista, proveedor ni DNS por ahora.",
  setupStepFirstEmailTitle: "Escribe y previsualiza tu primer correo",
  setupStepFirstSendApiAbout:
    "Envía tu primer mensaje a través de la API transaccional con tu nueva clave.",
  setupStepFirstSendApiTitle: "Envía tu primer correo API",
  setupStepFirstSendApiYoullNeed:
    "una clave API y un dominio de envío verificado.",
  setupStepFirstSendCampaignAbout:
    "Escríbela, elige quién la recibe y envíala.",
  setupStepFirstSendCampaignTitle: "Envía tu primera campaña",
  setupStepFirstSendCampaignYoullNeed:
    "una lista con contactos suscritos y un dominio de envío verificado.",
  setupStepNoteDone: ", completado: ",
  setupStepNoteLater: ": ",
  setupStepNoteNext: ", siguiente: ",
  setupStepOrgAbout:
    "Guarda los contactos, campañas y ajustes de envío de una marca. ¿Envías para varias marcas? Puedes añadir las demás después.",
  setupStepOrgTitle: "Nombra tu organización",
  setupStepPrefix: "Paso {number}",
  setupStepProviderAbout:
    "Mailquilt envía a través de tu propia cuenta, al precio de tu proveedor.",
  setupStepProviderTitle: "Conecta tu proveedor de envío",
  setupStepProviderYoullNeed:
    "las credenciales de tu proveedor (Lettermint UE y Postmark funcionan sin aprobación sandbox, junto a Amazon SES, Mailgun, SendGrid o SMTP).",
  setupTrackSwitchError:
    "Mailquilt no pudo cambiar tu recorrido de configuración. Inténtalo de nuevo.",
  setupTrackSwitchToApiAction: "Cambiar a configuración API",
  setupTrackSwitchToApiPrompt: "¿Prefieres enviar correos por API? ",
  setupTrackSwitchToApiToast: "Cambiado a configuración API",
  setupTrackSwitchToCampaignAction: "Cambiar a configuración de campañas",
  setupTrackSwitchToCampaignPrompt: "¿Prefieres enviar campañas? ",
  setupTrackSwitchToCampaignToast: "Cambiado a configuración de campañas",
  setupYoullNeedPrefix: "Necesitarás",
  testContactActionLabel: "Añadir contacto de prueba",
  testContactAddedToast: "{email} añadido a {list}",
  testContactButtonLabel: "Añadir contacto de prueba",
  testContactCreateListOption: "Crear lista “Test recipients” (opt-in simple)",
  testContactDescriptionAutoCreate:
    "Mailquilt creará o reutilizará una lista “Test recipients” de opt-in simple y suscribirá esta dirección al instante para que puedas enviar una campaña de prueba.",
  testContactDescriptionDefault:
    "Elige qué lista recibe esta dirección para poder enviar una campaña de prueba enseguida.",
  testContactDescriptionPicker:
    "Suscribe esta dirección a una lista existente o crea una lista “Test recipients” de opt-in simple para enviar una campaña de prueba enseguida.",
  testContactEmailLabel: "Dirección de correo",
  testContactErrorBlocked:
    "Esta dirección de correo está bloqueada para recibir mensajes en esta organización.",
  testContactErrorFallback:
    "Mailquilt no pudo añadir ese contacto de prueba. Comprueba tu conexión e inténtalo de nuevo.",
  testContactErrorRateLimited:
    "Demasiadas solicitudes ahora mismo. Espera un momento e inténtalo de nuevo.",
  testContactErrorReadOnly:
    "Esta organización es de solo lectura. Pide a un propietario o administrador que revise la facturación.",
  testContactListDoubleOptIn: "{name} (doble opt-in)",
  testContactListLabel: "Lista",
  testContactListsFailedDescription:
    "Comprueba tu conexión e inténtalo de nuevo.",
  testContactListsFailedTitle: "No se pudieron cargar tus listas",
  testContactListsLoading: "Cargando listas…",
  testContactTitle: "Añadir un contacto de prueba",
} as const satisfies HomeAuthMessages;
