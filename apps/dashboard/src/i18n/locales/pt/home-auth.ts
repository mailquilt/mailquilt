import type { HomeAuthMessages } from "../en/home-auth.ts";

export const ptHomeAuth = {
  accountActiveSessionsEmptyDescription:
    "Nenhuma sessão ativa encontrada para sua conta.",
  accountActiveSessionsEmptyTitle: "Nenhuma sessão ativa",
  accountActiveSessionsHeading: "Sessões ativas",
  accountActiveSessionsIntro: "Dispositivos conectados atualmente a {email}.",
  accountActiveSessionsLoadFailed:
    "Não foi possível carregar as sessões ativas",
  accountActiveSessionsLoading: "Carregando sessões ativas",
  accountAuthAppActive: "App autenticador ativo",
  accountAuthAppQrAria: "QR code do app autenticador",
  accountAuthAppScanAbout:
    "Escaneie o QR code com seu app autenticador e informe o código de 6 dígitos para confirmar.",
  accountAuthAppTitle: "App autenticador",
  accountBackupCodesCopiedToast: "Códigos de backup copiados",
  accountBackupCodesCopyButton: "Copiar códigos",
  accountBackupCodesCopyFallbackDesc: "Copie os códigos manualmente.",
  accountBackupCodesDownloadDone: "Já salvei estes códigos",
  accountBackupCodesHeading:
    "Códigos de backup. Salve agora, eles não serão mostrados novamente.",
  accountBackupCodesRegenAction: "Gerar novos códigos",
  accountBackupCodesRegenActionName: "Regerar códigos de backup",
  accountBackupCodesRegenButton: "Regerar códigos",
  accountBackupCodesRegenDescription:
    "Gerar novos códigos invalida todos os códigos anteriores não usados.",
  accountBackupCodesRegenTitle: "Regerar códigos de backup",
  accountBackupCodesRegenToast: "Novos códigos de backup gerados",
  accountClipboardErrorTitle:
    "Não foi possível acessar a área de transferência",
  accountCurrentPasswordLabel: "Senha atual",
  accountCurrentSession: "Sessão atual",
  accountDeviceBrowserFallback: "Navegador",
  accountDeviceOsUnknown: "SO desconhecido",
  accountDeviceUnknown: "Dispositivo desconhecido",
  accountDisableTwoFactorAction: "Desativar 2FA",
  accountDisableTwoFactorActionName: "Desativar autenticação em dois fatores",
  accountDisableTwoFactorDescription:
    "Sua conta exigirá apenas senha ou link mágico para entrar. Proprietários da organização são avisados quando a 2FA é desativada.",
  accountDisableTwoFactorTitle: "Desativar autenticação em dois fatores",
  accountDisableTwoFactorToast: "Autenticação em dois fatores desativada",
  accountEnableTwoFactorAbout:
    "Proteja sua conta com um app autenticador como 1Password, Senhas da Apple ou Google Authenticator.",
  accountEnableTwoFactorButton: "Configurar app",
  accountEnableTwoFactorBusy: "Iniciando configuração…",
  accountEnableTwoFactorIntro:
    "Confirme sua senha atual para gerar um QR code e códigos de backup. A 2FA exige uma senha de conta e não está disponível para contas criadas apenas com Google, GitHub ou link mágico.",
  accountEnableTwoFactorToast: "Autenticação em dois fatores ativada",
  accountLastActiveAt: "Última atividade {when}",
  accountManualSetupKeyCopyFallbackDesc: "Copie a chave manualmente.",
  accountManualSetupKeyCopiedToast: "Chave de configuração copiada",
  accountManualSetupKeyLabel: "Chave de configuração manual",
  accountOnboardingEmailsAbout:
    "Escolha se o Mailquilt Cloud envia mensagens de boas-vindas, acompanhamentos de configuração para proprietários e admins e lembretes de fim de teste. Alertas de segurança e avisos de cobrança continuam chegando.",
  accountOnboardingEmailsDescription:
    "Inclui e-mails de boas-vindas, acompanhamentos após 24–48 horas quando falta um provedor ou domínio e lembretes 3–5 dias e 1–2 dias antes do fim do teste.",
  accountOnboardingEmailsLoadFailed:
    "O Mailquilt não conseguiu carregar suas preferências de e-mail",
  accountOnboardingEmailsSaveError:
    "O Mailquilt não conseguiu salvar sua preferência de e-mail. Tente novamente.",
  accountOnboardingEmailsTitle: "E-mails de integração",
  accountOnboardingEmailsToggleLabel: "Receber e-mails de integração",
  accountOnboardingEmailsTurnedOffToast: "E-mails de integração desativados",
  accountOnboardingEmailsTurnedOnToast: "E-mails de integração ativados",
  accountReloadAndReturn: "Recarregar e voltar",
  accountReturnToOrg: "Voltar à organização",
  accountReturnToOrgBusy: "Confirmando sessão…",
  accountRevokeDeviceAria: "Revogar {device}",
  accountRevokeOtherSessionsAction: "Revogar outras sessões",
  accountRevokeOtherSessionsDescription:
    "Todos os outros dispositivos conectados a {email} serão desconectados imediatamente. Sua sessão atual continuará ativa.",
  accountRevokeOtherSessionsTitle: "Revogar outras sessões",
  accountRevokeOtherSessionsToast: "Todas as outras sessões revogadas",
  accountRevokeSessionError:
    "O Mailquilt não conseguiu revogar essa sessão. Verifique sua conexão e tente novamente.",
  accountRevokeSessionToast: "Sessão revogada",
  accountRevokingBusy: "Revogando…",
  accountRevokingDeviceAria: "Revogando {device}",
  accountSessionSyncFailedBanner:
    "A 2FA foi ativada, mas o Mailquilt não conseguiu atualizar sua sessão.",
  accountSessionSyncRetry: "Tentar atualizar sessão",
  accountSessionSyncRetryBusy: "Atualizando sessão…",
  accountSignedInAt: "Conectado em {when}",
  accountTwoFactorEnabledAbout:
    "Sua conta exige um código de 6 dígitos do autenticador ou um código de backup sempre que você entra.",
  accountTwoFactorTitle: "Autenticação em dois fatores",
  accountUnknownIp: "IP desconhecido",
  accountVerifyAndEnable: "Verificar e ativar",
  authAlreadyHaveAccount: "Já tem uma conta?",
  authAlreadyVerified: "Já verificou seu e-mail?",
  authBackToSignIn: "Voltar para entrar",
  authBackupCodeLabel: "Código de backup",
  authBackupCodeRequired: "Informe um dos seus códigos de backup.",
  authCallbackAccessDenied:
    "Acesso cancelado. Tente novamente quando estiver pronto.",
  authCallbackAccountAlreadyLinked:
    "Essa conta externa já está vinculada a outra conta do Mailquilt.",
  authCallbackAccountNotLinked:
    "O Mailquilt não conseguiu vincular essa conta externa. Verifique seu e-mail ou entre primeiro com e-mail.",
  authCallbackEmailDoesNotMatch:
    "O e-mail do provedor externo não corresponde a esta conta.",
  authCallbackEmailNotFound:
    "Seu provedor externo não compartilhou um e-mail. Tente outro método de acesso.",
  authCallbackEmailNotVerified:
    "Sua conta externa precisa ter um e-mail verificado para entrar.",
  authCallbackExpiredToken:
    "Esse link de acesso expirou. Solicite um novo link para entrar.",
  authCallbackFailedTryAgain:
    "Não foi possível concluir o acesso. Tente novamente.",
  authCallbackFailedTrySignInAgain:
    "Não foi possível concluir o acesso. Tente entrar novamente.",
  authCallbackInternalError: "Algo deu errado ao entrar. Tente novamente.",
  authCallbackInvalidToken:
    "Esse link de acesso é inválido ou já foi usado. Solicite um novo link.",
  authCallbackProviderNotFound:
    "Esse provedor de acesso não está disponível neste Mailquilt.",
  authCallbackSessionExpired:
    "Sua sessão de acesso expirou. Tente entrar novamente.",
  authCallbackSignUpClosed:
    "O cadastro é apenas por convite neste Mailquilt. Peça um convite a quem o administra.",
  authCallbackUnableToGetUserInfo:
    "O Mailquilt não conseguiu ler seu perfil no provedor. Tente novamente.",
  authCallbackUnableToLinkAccount:
    "O Mailquilt não conseguiu vincular essa conta externa. Tente entrar com e-mail.",
  authCaptchaLabel: "Verificação humana",
  authCaptchaLoadFailed: "Falha ao carregar a verificação humana.",
  authCaptchaRequired: "Complete a verificação e tente novamente.",
  authCheckEmailHeading: "Verifique seu e-mail",
  authCheckEmailSpamNote:
    "Não chegou após um minuto? Confira as pastas de spam e promoções.",
  authCheckInboxDescriptionAfterEmail:
    ". Abra para concluir a criação da conta. O link vale por uma hora.",
  authCheckInboxDescriptionBeforeEmail: "Enviamos um link para ",
  authCheckInboxDescriptionNoEmail:
    "Abra o link que enviamos para concluir sua conta. Não recebeu? Informe seu e-mail para receber outro.",
  authCheckInboxHeading: "Verifique sua caixa de entrada",
  authCheckInboxSpamPrefix:
    "Não chegou após um minuto? Confira spam e promoções, ou ",
  authCheckInboxUseDifferentAddress: "use outro endereço",
  authCreateAccountButton: "Criar conta",
  authCreateAccountLink: "Criar uma conta",
  authCreatingAccountBusy: "Criando conta…",
  authEmailLabel: "E-mail",
  authEmailSignInLinkInstead: "Enviar link de acesso por e-mail",
  authEmailVerifiedDescription: "Seu endereço de e-mail foi confirmado.",
  authEmailVerifiedTitle: "E-mail verificado",
  authErrorCaptchaFailed: "Complete a verificação e tente novamente.",
  authErrorExpiredToken:
    "Este link expirou. Solicite um novo link para continuar.",
  authErrorFallback: "Algo deu errado. Tente novamente.",
  authErrorInvalidCode:
    "Esse código de verificação não confere. Verifique e tente novamente.",
  authErrorInvalidCredentials: "E-mail ou senha incorretos.",
  authErrorInvalidPassword: "Sua senha está incorreta.",
  authErrorInvalidToken:
    "Este link não funciona. Solicite um novo link para continuar.",
  authErrorInvalidTwoFactorCookie:
    "Sua janela de verificação expirou. Entre novamente para continuar.",
  authErrorPasswordCompromised:
    "Esta senha apareceu em um vazamento de dados. Escolha outra senha.",
  authErrorPasswordNotSet:
    "Esta conta não tem senha porque foi criada com provedor externo ou link mágico. A 2FA exige atualmente uma conta com senha.",
  authErrorPasswordTooLong: "Use uma senha de no máximo {max} caracteres.",
  authErrorPasswordTooShort: "Use uma senha de pelo menos {min} caracteres.",
  authErrorRateLimited: "Muitas tentativas. Tente novamente mais tarde.",
  authErrorRecentSignInRequired:
    "Esta ação exige um acesso nos últimos {minutes} minutos. Confirme seu acesso para continuar.",
  authErrorSessionExpired:
    "Você foi desconectado. Entre novamente para continuar.",
  authErrorSignUpClosed:
    "O cadastro acabou de fechar neste Mailquilt. Peça acesso a quem o administra.",
  authErrorTooManyInvalidCodes:
    "Muitos códigos incorretos. Entre novamente para solicitar outro.",
  authErrorUnreachable:
    "Não foi possível conectar ao Mailquilt. Verifique sua conexão e tente novamente.",
  authForgotPasswordDescription:
    "Informe o e-mail da sua conta e enviaremos um link para escolher uma nova senha.",
  authForgotPasswordHeading: "Redefinir sua senha",
  authForgotPasswordLink: "Esqueceu a senha?",
  authForgotPasswordResend: "Reenviar link",
  authForgotPasswordResendIn: "Reenviar link em {seconds}s",
  authForgotPasswordResendStatus:
    "Enviamos outro link caso exista uma conta para {email}.",
  authForgotPasswordSentAfterEmail:
    ", enviamos um link para redefinir sua senha. Ele vale por uma hora.",
  authForgotPasswordSentBeforeEmail: "Se existir uma conta para ",
  authForgotPasswordSubmit: "Enviar link",
  authForgotPasswordTryDifferentEmail: "Tentar outro e-mail",
  authForgotPasswordUnavailableDescription:
    "Este Mailquilt ainda não tem e-mails de conta configurados, então não pode enviar links de redefinição. Peça ajuda ao administrador.",
  authForgotPasswordUnavailableHeading: "Redefinição não configurada",
  authLinkDoesNotWorkDescription:
    "Ele pode ter sido copiado só em parte. Informe seu e-mail para enviarmos um novo link.",
  authLinkDoesNotWorkHeading: "Este link não funciona",
  authLinkExpiredDescription:
    "Links de verificação valem por uma hora. Informe seu e-mail para enviarmos um novo link.",
  authLinkExpiredHeading: "Este link expirou",
  authMagicLinkSendAnother: "Enviar outro link",
  authMagicLinkSendButton: "Enviar link de acesso",
  authMagicLinkSentDescription:
    "Abra o link no seu e-mail para entrar. Ele expira em 5 minutos.",
  authMagicLinkSentTitle: "Enviamos um link de acesso para {email}.",
  authMagicLinkUsePasswordInstead: "Entrar com senha",
  authNewPasswordLabel: "Nova senha",
  authNewToMailquilt: "Novo no Mailquilt?",
  authOpenInbox: "Abrir {inbox}",
  authPasswordHint: "{min} a {max} caracteres.",
  authPasswordLabel: "Senha",
  authRecentSignInConfirmAction: "Confirmar acesso",
  authRecentSignInConfirmed:
    "Acesso confirmado. Você já pode tentar novamente.",
  authRecentSignInNeededPrefix: "Acesso recente necessário. {requirement}",
  authRecentSignInRequiredGeneric:
    "Exige acesso nos últimos {minutes} minutos.",
  authRecentSignInRequiredWithAction:
    "{action} exige acesso nos últimos {minutes} minutos.",
  authRememberedPassword: "Lembrou a senha?",
  authResetLinkExpiredAskAdmin:
    "Links de redefinição valem por uma hora e só podem ser usados uma vez. Peça ajuda ao administrador.",
  authResetLinkExpiredRequestNew:
    "Links de redefinição valem por uma hora e só podem ser usados uma vez. Solicite um novo link para escolher outra senha.",
  authResetLinkInvalidAskAdmin:
    "Este link de redefinição pode ter expirado, já ter sido usado ou sido copiado só em parte. Peça ajuda ao administrador.",
  authResetLinkInvalidRequestNew:
    "Este link de redefinição pode ter expirado, já ter sido usado ou sido copiado só em parte. Solicite um novo link para escolher outra senha.",
  authResetLinkRequestNewButton: "Solicitar novo link",
  authResetPasswordBusy: "Redefinindo senha…",
  authResetPasswordButton: "Redefinir senha",
  authResetPasswordDescription:
    "Salvar uma nova senha desconecta todas as sessões existentes.",
  authResetPasswordHeading: "Escolha uma nova senha",
  authResetPasswordUpdatedDescription:
    "Sua nova senha foi salva e suas sessões anteriores foram desconectadas. Entre com sua nova senha para continuar.",
  authResetPasswordUpdatedHeading: "Senha atualizada",
  authSendLinkBusy: "Enviando link…",
  authSendVerificationLinkButton: "Enviar novo link",
  authSendVerificationLinkError:
    "Não foi possível enviar o link. Aguarde um minuto e tente novamente.",
  authSendVerificationLinkSent: "Enviamos um novo link para {email}.",
  authSendingBusy: "Enviando…",
  authShowFieldAria: "Mostrar {field}",
  authSignInButton: "Entrar",
  authSignInDescriptionDefault: "Continue suas campanhas de onde parou.",
  authSignInDescriptionInvitation:
    "Entre com o endereço de e-mail para o qual o convite foi enviado.",
  authSignInDescriptionJustSetUp:
    "Sua conta de admin está pronta. Entre com ela para continuar.",
  authSignInDescriptionTwoFactor: "Confirme que é você para concluir o acesso.",
  authSignInDescriptionVerified:
    "Entre para configurar sua organização e começar a enviar.",
  authSignInHeading: "Entrar",
  authSignInTwoFactorHeading: "Verificação em dois fatores",
  authSignUpClosedDescription:
    "Este Mailquilt é apenas por convite. Peça acesso a quem o administra.",
  authSignUpClosedHeading: "Cadastro fechado",
  authSignUpDescriptionHosted:
    "Comece seu teste grátis de 14 dias. Sem cartão de crédito, até 10.000 e-mails e 2 organizações.",
  authSignUpDescriptionSelfHosted:
    "Leva um minuto. Você confirmará seu e-mail para concluir.",
  authSignUpHeading: "Crie sua conta",
  authSignUpStartTrialButton: "Iniciar teste grátis de 14 dias",
  authSigningInBusy: "Entrando…",
  authSocialContinueWith: "Continuar com {provider}",
  authSocialContinuingBusy: "Continuando…",
  authSocialDivider: "ou com e-mail",
  authStepUpCheckingMethods: "Verificando métodos de acesso…",
  authStepUpConfirmAction: "Confirmar acesso",
  authStepUpConfirmBusy: "Confirmando…",
  authStepUpConfirmPasswordTitle: "Confirme sua senha",
  authStepUpConfirmSignInTitle: "Confirme seu acesso",
  authStepUpConfirmedDescription:
    "Você pode continuar pelos próximos {minutes} minutos.",
  authStepUpConfirmedTitle: "Acesso confirmado",
  authStepUpDefaultAction: "Esta ação",
  authStepUpDefaultTarget: "esta página",
  authStepUpErrorFallback:
    "Não foi possível confirmar sua senha. Verifique sua conexão e tente novamente.",
  authStepUpErrorInvalidPassword:
    "Senha incorreta. Tente novamente ou entre de outra forma.",
  authStepUpErrorRateLimited:
    "Muitas tentativas. Tente mais tarde ou entre de outra forma.",
  authStepUpErrorSignInRequired:
    "Sua sessão terminou. Entre novamente para continuar.",
  authStepUpForgotLink: "Esqueceu? Entrar de outra forma",
  authStepUpInOrg: " em {organization}",
  authStepUpPasswordMaxLength: "Use no máximo {max} caracteres.",
  authStepUpPasswordRequired: "Informe sua senha.",
  authStepUpPasswordlessGeneric:
    "Sua conta entra sem senha. Saia e entre novamente para voltar direto para {target}.",
  authStepUpPasswordlessGitHub:
    "Sua conta entra com GitHub. Saia e entre novamente para voltar direto para {target}.",
  authStepUpPasswordlessGoogle:
    "Sua conta entra com Google. Saia e entre novamente para voltar direto para {target}.",
  authStepUpPasswordlessTwoFactor:
    "Sua conta usa 2FA. Saia e entre novamente com seu app autenticador para voltar direto para {target}.",
  authStepUpRetryingBusy: "Tentando novamente…",
  authStepUpSessionRefreshError:
    "Sua senha foi confirmada, mas o Mailquilt não conseguiu atualizar sua sessão. Recarregue a página ou tente novamente.",
  authStepUpSignOutAction: "Sair e voltar aqui",
  authStepUpSignOutBusy: "Saindo…",
  authStepUpSignOutError:
    "Não foi possível sair. Verifique sua conexão e tente novamente.",
  authStepUpStatusError:
    "Não foi possível verificar seus métodos de acesso. Tente novamente ou saia e volte aqui.",
  authTotpCodeFormat: "Informe um código de verificação de 6 dígitos.",
  authTotpCodeRequired: "Informe o código de 6 dígitos do seu app.",
  authTwoFactorBackupPrompt:
    "Informe um dos seus códigos de backup não usados para concluir o acesso.",
  authTwoFactorTotpPrompt:
    "Informe o código de 6 dígitos do seu app autenticador para concluir o acesso.",
  authTwoFactorUseAppCode: "Usar código do app",
  authTwoFactorUseBackupCode: "Usar código de backup",
  authVerificationCodeLabel: "Código de verificação",
  authVerifyButton: "Verificar",
  authVerifyEmailFirstDescription:
    "Abra o link que enviamos por e-mail para concluir seu cadastro.",
  authVerifyEmailFirstTitle: "Verifique seu e-mail primeiro",
  authVerifyingBusy: "Verificando…",
  authVerificationResendIn: "{label} em {seconds}s",
  authYourNameLabel: "Seu nome",
  homeActiveKeyMany: "{count} chaves ativas",
  homeActiveKeyOne: "{count} chave ativa",
  homeAddPostalAddress: "Adicionar endereço postal",
  homeAddSendingDomain: "Adicionar domínio",
  homeAgoDays: "há {count} d",
  homeAgoHours: "há {count} h",
  homeAgoMinutes: "há {count} min",
  homeApiAccessHeading: "Acesso à API",
  homeApiKeysButton: "Chaves de API",
  homeApiKeysLoadFailed: "Não foi possível carregar as chaves de API agora.",
  homeApiKeysNone: "Nenhuma chave de API ativa ainda.",
  homeAudienceLabel: "Audiência",
  homeAudienceWithSuppressed: "{lists}, {suppressed} suprimidos",
  homeCampaignCountMany: "{count} campanhas",
  homeCampaignCountOne: "{count} campanha",
  homeCampaignDescription:
    "Audiência, envios recentes e configuração de envio.",
  homeCampaignRowPrepared: "preparados",
  homeCampaignRowPreparing: "Preparando…",
  homeCampaignRowSentRate: "{rate} enviados",
  homeCampaignStatusCancelled: "Cancelada",
  homeCampaignStatusPaused: "Pausada",
  homeCampaignStatusPreparing: "Preparando",
  homeCampaignStatusSending: "Enviando",
  homeCampaignSublineActive: "{status}, {when}",
  homeCampaignSublineActiveProvider: "{status}, {when}, {provider}",
  homeCampaignSublineDraft: "Rascunho, {day}",
  homeCampaignSublineDraftList: "Rascunho, {day}, {list}",
  homeCampaignSublineScheduled: "Agendada, {day} às {time}",
  homeCampaignSublineScheduledList: "Agendada, {day} às {time}, {list}",
  homeCampaignSublineSent: "Enviada {day}",
  homeCampaignSublineSentProvider: "Enviada {day}, {provider}",
  homeConnectProvider: "Conectar provedor",
  homeCreateApiKey: "Criar chave de API",
  homeDefaultChip: "Padrão",
  homeDefaultChipCampaigns: "Padrão campanhas",
  homeDefaultChipTransactional: "Padrão transacional",
  homeDeliveredAcross: "{rate} em {campaigns}",
  homeDeliveryRateLabel: "Taxa de entrega",
  homeDescriptionTransactional:
    "Envios via API, taxa de entrega e configuração de envio.",
  homeDomainAllPassing: "Todos os domínios válidos",
  homeDomainBannerManyDescription:
    "Campanhas de domínios com falhas de DKIM ou DMARC ficam retidas até os registros DNS passarem.",
  homeDomainBannerManyTitle:
    "{count} domínios de envio precisam de ajustes DNS",
  homeDomainBannerNoneDescriptionManage:
    "Adicione e verifique um domínio de envio com registros DKIM e DMARC válidos para enviar campanhas.",
  homeDomainBannerNoneDescriptionMember:
    "Peça a um admin ou proprietário para adicionar e verificar um domínio antes de enviar campanhas.",
  homeDomainBannerNoneTitle: "Nenhum domínio de envio adicionado",
  homeDomainBannerSingleDescriptionAfter: " possam ser enviadas.",
  homeDomainBannerSingleDescriptionBefore:
    "Corrija {failing} para que campanhas de ",
  homeDomainBannerSingleFallbackFailing: "seus registros DKIM e DMARC",
  homeDomainBannerSingleTitleSuffix: " precisa de ajustes DNS",
  homeDomainNeedsFixesMany: "{count} domínios precisam de ajustes DNS",
  homeDomainNeedsFixesOne: "{count} domínio precisa de ajustes DNS",
  homeDomainNoneAdded: "Nenhum domínio adicionado",
  homeDomainUncheckedMany: "{count} domínios ainda não verificados",
  homeDomainUncheckedOne: "{count} domínio ainda não verificado",
  homeDomainsLink: "Domínios",
  homeDraftsDetailEmpty: "Nenhum rascunho pendente",
  homeDraftsDetailReady: "Pronto para editar ou enviar",
  homeDraftsLabel: "Rascunhos",
  homeEmailsSentLabel: "E-mails enviados",
  homeFailedDetail: "Rejeições e falhas",
  homeFailedLabel: "Falhas",
  homeFixDnsRecords: "Corrigir DNS",
  homeImportCsv: "Importar CSV",
  homeJustNow: "Agora mesmo",
  homeKeyNeverUsed: "Nunca usada",
  homeKeyUsedAgo: "Usada {when}",
  homeLast30Days: "Últimos 30 dias",
  homeLatest50In30d: "Últimos 50 em 30 d",
  homeListCountMany: "{count} listas",
  homeListCountOne: "{count} lista",
  homeListsEmpty: "Nenhuma lista criada ainda.",
  homeListsHeading: "Listas",
  homeLoadFailedTitle: "Não foi possível carregar sua visão geral",
  homeLoadingLabel: "Carregando visão geral",
  homeManageLink: "Gerenciar",
  homeMissingPostalDescriptionManage:
    "Adicione o endereço postal da sua organização. Campanhas não podem ser enviadas sem ele.",
  homeMissingPostalDescriptionMember:
    "Peça a um admin ou proprietário para adicionar um endereço postal antes de enviar campanhas.",
  homeMissingPostalTitle: "Endereço postal obrigatório antes de enviar",
  homeMissingProviderDescriptionManage:
    "Conecte um provedor de envio para poder enviar campanhas e e-mails de teste.",
  homeMissingProviderDescriptionMember:
    "Peça a um admin ou proprietário para conectar um provedor antes de enviar campanhas.",
  homeMissingProviderTitle: "Nenhum provedor conectado",
  homeNewCampaign: "Nova campanha",
  homeNextScheduledLabel: "Próximo agendamento",
  homeNoCampaignsYet: "Nenhuma campanha ainda.",
  homeNoSendsYet: "Nenhum envio ainda",
  homeNoTransactionalYet: "Nenhuma mensagem transacional ainda.",
  homeOpenDraft: "Abrir rascunho",
  homeOverviewTitleDetail: "Visão geral",
  homeRatePerMinute: "{rate} / min, ",
  homeRecentCampaignsHeading: "Campanhas recentes",
  homeRecentTransactionalHeading: "Transacionais recentes",
  homeSendTestEmail: "Enviar teste",
  homeSendingDomainsLabel: "Domínios de envio",
  homeSendingSetupEmpty: "Nenhum provedor ou domínio configurado ainda.",
  homeSendingSetupHeading: "Configuração de envio",
  homeSent30dLabel: "Enviados (30 d)",
  homeSentRecentLabel: "Enviados (recentes)",
  homeTransactionalScheduledAt: "{day} às {time}",
  homeTransactionalStatusBounced: "Rejeitado",
  homeTransactionalStatusCancelled: "Cancelado",
  homeTransactionalStatusDelivered: "Entregue",
  homeTransactionalStatusFailed: "Falhou",
  homeTransactionalStatusQueued: "Na fila",
  homeTransactionalStatusSandbox: "Sandbox",
  homeTransactionalStatusScheduled: "Agendado",
  homeTransactionalStatusSending: "Enviando",
  homeViaHttpApi: "Via API HTTP",
  homeViewAllCount: "Ver tudo ({count})",
  homeViewAllMessages: "Ver todas as mensagens",
  homeWhatsNextAutomationsDesc:
    "Envie um e-mail de boas-vindas quando alguém entrar.",
  homeWhatsNextAutomationsTitle: "Configurar uma automação",
  homeWhatsNextDismissAria: "Ocultar próximos passos",
  homeWhatsNextHeading: "Próximos passos",
  homeWhatsNextMembersDesc:
    "Compartilhe rascunhos, relatórios e configuração de domínios.",
  homeWhatsNextMembersTitle: "Convidar alguém da equipe",
  homeWhatsNextSubheading: "Passos opcionais após seu primeiro envio",
  homeWhatsNextTrackingDesc: "Acompanhe aberturas e cliques no seu subdomínio.",
  homeWhatsNextTrackingTitle: "Adicionar domínio de rastreamento",
  layoutAuthCostCaption:
    "Enviado pelo seu próprio Amazon SES pelo preço de tabela de US$ 0,10 por 1.000 e-mails. O Mailquilt nunca cobra por contato.",
  layoutAuthCostLine1: "12.480 contatos.",
  layoutAuthCostLine2: "Uma campanha.",
  layoutAuthCostLine3: "US$ 1,25 para enviar.",
  layoutAuthHostedCaption:
    "Campanhas, automações e API transacional via Amazon SES, Lettermint (UE), Postmark, Mailgun, SendGrid ou SMTP. Zero taxa sobre envio.",
  layoutAuthHostedLine1: "Assinantes ilimitados.",
  layoutAuthHostedLine2: "Uma conta mensal fixa.",
  layoutAuthHostedLine3: "US$ 19/mês no Starter.",
  layoutAuthOpenSourcePrefix: "O Mailquilt é open source. ",
  layoutAuthReadCodeOnGitHub: "Ver o código no GitHub",
  layoutCommandPaletteAnnounceAvailable: "{count} comandos disponíveis",
  layoutCommandPaletteAnnounceNoMatches: "Sem resultados para {query}",
  layoutCommandPaletteAnnounceResultMany: "{count} resultados para {query}",
  layoutCommandPaletteAnnounceResultOne: "{count} resultado para {query}",
  layoutCommandPaletteAnnounceSearching:
    "Buscando campanhas, listas, modelos e contatos",
  layoutCommandPaletteClearSearch: "Limpar busca",
  layoutCommandPaletteCloseDesktopAria: "Fechar paleta de comandos",
  layoutCommandPaletteCloseMobileAria: "Fechar busca",
  layoutCommandPaletteCurrent: "Atual",
  layoutCommandPaletteDescription:
    "Busque campanhas, contatos, listas, modelos, navegação e ações rápidas.",
  layoutCommandPaletteFailedMany:
    "Não foi possível buscar em {leading} ou {trailing} agora.",
  layoutCommandPaletteFailedOne: "Não foi possível buscar em {resource} agora.",
  layoutCommandPaletteFooterNavigate: "Navegar",
  layoutCommandPaletteFooterOpen: "Abrir",
  layoutCommandPaletteFooterShortcuts: "Atalhos",
  layoutCommandPaletteGroupNavigate: "Navegar",
  layoutCommandPaletteGroupQuickActions: "Ações rápidas",
  layoutCommandPaletteGroupSwitchOrg: "Trocar organização",
  layoutCommandPaletteImportContacts: "Importar contatos",
  layoutCommandPaletteInputAria: "Buscar comandos e espaço de trabalho",
  layoutCommandPaletteInputPlaceholder:
    "Buscar campanhas, contatos, listas, modelos ou ações...",
  layoutCommandPaletteListSubscribed: "{count} inscritos",
  layoutCommandPaletteNewAutomation: "Nova automação",
  layoutCommandPaletteNewTemplate: "Novo modelo",
  layoutCommandPaletteNoMatchesHint:
    "Verifique a ortografia ou busque por assunto, nome da lista ou endereço de e-mail.",
  layoutCommandPaletteNoMatchesTitle: "Sem resultados para “{query}”",
  layoutCommandPaletteResourceCampaigns: "campanhas",
  layoutCommandPaletteResourceContacts: "contatos",
  layoutCommandPaletteResourceLists: "listas",
  layoutCommandPaletteResourceTemplates: "modelos",
  layoutCommandPaletteResultsAria: "Resultados da busca",
  layoutCommandPaletteSearching:
    "Buscando campanhas, listas, modelos e contatos...",
  layoutCommandPaletteTitle: "Paleta de comandos",
  layoutCopyableOpen: "Abrir",
  layoutCrashAuthTitle: "Algo deu errado",
  layoutCrashCopyError: "Copiar erro",
  layoutCrashCopyFailed: "Não foi possível copiar. Selecione o texto acima.",
  layoutCrashErrorDetails: "Detalhes do erro",
  layoutCrashPageTitle: "Esta página encontrou um erro",
  layoutCrashReload: "Recarregar",
  layoutCrashReportLink: "relate no GitHub",
  layoutCrashReportPrefix: "Se acontecer novamente, ",
  layoutCrashWhatHappened:
    "O Mailquilt encontrou um erro inesperado. O que você salvou está seguro.",
  layoutDateRangeApply: "Aplicar",
  layoutDateRangeCloseAria: "Fechar seletor de período",
  layoutDateRangeCustom: "Período personalizado",
  layoutDateRangeExceeded: "O período não pode exceder {maxDays} dias",
  layoutDateRangeLabel: "Período",
  layoutDateRangePresetLast30d: "Últimos 30 dias",
  layoutDateRangePresetLast7d: "Últimos 7 dias",
  layoutDateRangePresetLast90d: "Últimos 90 dias",
  layoutDateRangePresetMtd: "Mês atual",
  layoutDateRangePresetQtd: "Trimestre atual",
  layoutDateRangePresetToday: "Hoje",
  layoutDateRangePresetYesterday: "Ontem",
  layoutDateRangeQuickRange: "Período rápido",
  layoutDateRangeQuickRanges: "Períodos rápidos",
  layoutDateRangeSelectEnd: "Selecione uma data final ({timeZone})",
  layoutDateRangeSelectRange: "Selecione um período ({timeZone})",
  layoutDateRangeSummaryMany: "{range} ({count} dias, {timeZone})",
  layoutDateRangeSummaryOne: "{range} ({count} dia, {timeZone})",
  layoutDismissAria: "Dispensar",
  layoutGoToMailquilt: "Ir para o Mailquilt",
  layoutLegalAcceptableUse: "Uso aceitável",
  layoutLegalAnd: " e ",
  layoutLegalPrefix: "Ao se cadastrar, você concorda com nossos ",
  layoutLegalPrivacy: "Privacidade",
  layoutLegalTerms: "Termos",
  layoutLoadFailedDefaultDescription:
    "O Mailquilt não conseguiu conectar ao servidor. Verifique sua conexão e tente novamente.",
  layoutNotFoundDescription:
    "O link pode estar desatualizado ou o endereço digitado incorretamente.",
  layoutNotFoundTitle: "Esta página não existe",
  layoutOpensInNewTabSr: " (abre em nova aba)",
  layoutPagerRange: "{from}–{to} de {total}",
  layoutPagerShowingCapped: "Mostrando {shown} de {total}",
  layoutPickerClearSearchAria: "Limpar busca de {label}",
  layoutPickerEmptyMessage: "Nenhum item correspondente",
  layoutPickerItemPlural: "opções",
  layoutPickerItemSingular: "opção",
  layoutPickerMatchAnnouncement: "{count} {item} correspondem",
  layoutPickerSearchAria: "Buscar {label}",
  layoutSelectionBarClearSr: " seleção",
  layoutSelectionBarCount: "{count} selecionados nesta página",
  layoutSessionCheckFailedDescriptionSignedIn:
    "Verifique sua conexão e tente novamente. Você não foi desconectado.",
  layoutSessionCheckFailedDescriptionSignedOut:
    "Verifique sua conexão e tente novamente.",
  layoutSessionCheckFailedTitle:
    "O Mailquilt não conseguiu verificar sua sessão",
  layoutShortcutsActionsHeading: "Ações",
  layoutShortcutsCloseAria: "Fechar atalhos de teclado",
  layoutShortcutsCloseDialog: "Fechar gaveta ou diálogo",
  layoutShortcutsDescription: "Navegue e crie em qualquer lugar do Mailquilt.",
  layoutShortcutsFooterNote:
    "Os atalhos pausam automaticamente enquanto você digita em um campo.",
  layoutShortcutsGoToAutomations: "Ir para Automações",
  layoutShortcutsGoToCampaigns: "Ir para Campanhas",
  layoutShortcutsGoToContacts: "Ir para Contatos",
  layoutShortcutsGoToHome: "Ir para Início",
  layoutShortcutsGoToLists: "Ir para Listas",
  layoutShortcutsGoToSettings: "Ir para Configurações",
  layoutShortcutsGoToTemplates: "Ir para Modelos",
  layoutShortcutsNavigationHeading: "Navegação",
  layoutShortcutsNewCampaign: "Nova campanha",
  layoutShortcutsOpenPalette: "Abrir paleta de comandos",
  layoutShortcutsShowSheet: "Mostrar atalhos de teclado",
  layoutShortcutsTitle: "Atalhos de teclado",
  layoutTryingAgainBusy: "Tentando novamente…",
  layoutUnsavedChangesDescription:
    "Você tem alterações não salvas. Se sair agora, suas edições serão perdidas.",
  layoutUnsavedChangesLeave: "Sair da página",
  layoutUnsavedChangesStay: "Ficar",
  layoutUnsavedChangesTitle: "Sair sem salvar?",
  setupApiKeyCountMany: "{count} chaves de API",
  setupApiKeyCountOne: "{count} chave de API",
  setupApiKeyCreatedSuffix: " criada(s). ",
  setupApiKeyMemberPrompt:
    "Peça a um admin ou proprietário para criar uma chave de API em Configurações.",
  setupApiKeyReady: "Chave de API pronta. ",
  setupCopyDesktopDnsLabel: "Copiar link para finalizar DNS no computador",
  setupCopyDesktopLinkLabel: "Copiar link para finalizar no computador",
  setupCopyLinkErrorToast:
    "Não foi possível copiar o link. Copie a URL da página.",
  setupCopyLinkSuccessToast: "Link de configuração copiado",
  setupCreateCampaignButton: "Criar campanha",
  setupDomainAddButton: "Adicionar domínio",
  setupDomainAddedManage: "foi adicionado e precisa de registros DNS válidos.",
  setupDomainAddedMember:
    "foi adicionado e precisa que um admin ou proprietário verifique o DNS.",
  setupDomainManageLink: "Gerenciar em Domínios",
  setupDomainMemberPrompt:
    "Peça a um admin ou proprietário para adicionar um domínio de envio.",
  setupDomainReadySuffix: " está pronto para envio. ",
  setupDomainSeeDnsButton: "Ver registros DNS",
  setupDomainViewLink: "Ver em Domínios",
  setupExploreStartersLink: "Explorar modelos iniciais",
  setupFirstEmailConnectProviderFirst: "Conectar provedor primeiro",
  setupFirstEmailDraftCreated: "Primeiro rascunho criado. ",
  setupFirstEmailOpenStudio: "Abrir no Campaign Studio",
  setupFirstEmailTemplateCreated: "Primeiro modelo criado. ",
  setupFirstEmailViewCampaigns: "Ver em Campanhas",
  setupFirstEmailViewTemplates: "Ver em Modelos",
  setupFirstSendCampaignDone: "Sua primeira campanha está a caminho. ",
  setupFirstSendTransactionalDone:
    "Seu primeiro e-mail transacional foi enviado. ",
  setupFirstSendViewTransactional: "Ver em Transacional",
  setupListLabelCampaigns:
    "Passos para sua primeira campanha, {completed} de {total} concluídos",
  setupListLabelTransactional:
    "Passos para seu primeiro e-mail transacional, {completed} de {total} concluídos",
  setupLoadFailedTitle: "Não foi possível carregar sua configuração",
  setupManageApiKeysLink: "Gerenciar chaves de API",
  setupMigratingPrefix: "Migrando de outra ferramenta? ",
  setupMigratingLink: "Importar supressões",
  setupMigratingSuffix: " primeiro.",
  setupOpenTransactionalButton: "Abrir Transacional",
  setupOrgReadyAfterName: " está pronta, e você é {role}.",
  setupPostalRequiredManagePrefix: "Obrigatório antes de enviar: ",
  setupPostalRequiredMember:
    "Obrigatório antes de enviar: peça a um admin ou proprietário para adicionar um endereço postal em Configurações.",
  setupProviderConnectedSuffix: " está conectado. ",
  setupProviderManageLink: "Gerenciar em Provedores",
  setupProviderMemberPrompt:
    "Peça a um admin ou proprietário para conectar um provedor de envio.",
  setupProviderViewLink: "Ver em Provedores",
  setupRoleAdmin: "admin",
  setupRoleMember: "membro",
  setupRoleOwner: "proprietário",
  setupStepActivateAboutAfterScope: " enquanto o DNS propaga.",
  setupStepActivateAboutBeforeScope: "Gere uma chave com o escopo ",
  setupStepActivateTitle: "Criar chave de API",
  setupStepActivateYoullNeed: "um nome de chave e o escopo transactional:send.",
  setupStepDomainAbout:
    "Gmail e Yahoo rejeitam e-mails de domínios sem DKIM e DMARC válidos, por isso as campanhas só saem de um domínio verificado.",
  setupStepDomainTitle: "Verificar domínio de envio",
  setupStepDomainYoullNeed:
    "os seletores DKIM do seu provedor e acesso ao DNS do seu domínio.",
  setupStepFirstEmailAbout:
    "Abra um rascunho inicial com seu kit de marca. Veja em desktop, celular e modo escuro no Campaign Studio. Sem lista, provedor ou DNS por enquanto.",
  setupStepFirstEmailAboutWithOrg:
    "Abra um rascunho inicial já estilizado com o kit de marca de {organization}. Veja em desktop, celular e modo escuro no Campaign Studio. Sem lista, provedor ou DNS por enquanto.",
  setupStepFirstEmailLaterNote: "Sem lista, provedor ou DNS por enquanto.",
  setupStepFirstEmailTitle: "Escrever e visualizar seu primeiro e-mail",
  setupStepFirstSendApiAbout:
    "Envie sua primeira mensagem pela API transacional usando sua nova chave.",
  setupStepFirstSendApiTitle: "Enviar primeiro e-mail via API",
  setupStepFirstSendApiYoullNeed:
    "uma chave de API e um domínio de envio verificado.",
  setupStepFirstSendCampaignAbout: "Escreva, escolha quem recebe e envie.",
  setupStepFirstSendCampaignTitle: "Enviar sua primeira campanha",
  setupStepFirstSendCampaignYoullNeed:
    "uma lista com contatos inscritos e um domínio de envio verificado.",
  setupStepNoteDone: ", concluído: ",
  setupStepNoteLater: ": ",
  setupStepNoteNext: ", próximo: ",
  setupStepOrgAbout:
    "Ela reúne os contatos, campanhas e ajustes de envio de uma marca. Envia para várias marcas? Você pode adicionar as outras depois.",
  setupStepOrgTitle: "Nomear sua organização",
  setupStepPrefix: "Passo {number}",
  setupStepProviderAbout:
    "O Mailquilt envia pela sua própria conta, pelo preço do seu provedor.",
  setupStepProviderTitle: "Conectar provedor de envio",
  setupStepProviderYoullNeed:
    "as credenciais do seu provedor (Lettermint UE e Postmark funcionam sem aprovação sandbox, junto com Amazon SES, Mailgun, SendGrid ou SMTP).",
  setupTrackSwitchError:
    "Não foi possível trocar seu fluxo de configuração. Tente novamente.",
  setupTrackSwitchToApiAction: "Mudar para configuração API",
  setupTrackSwitchToApiPrompt: "Vai enviar e-mails por API? ",
  setupTrackSwitchToApiToast: "Alterado para configuração API",
  setupTrackSwitchToCampaignAction: "Mudar para configuração de campanhas",
  setupTrackSwitchToCampaignPrompt: "Vai enviar campanhas? ",
  setupTrackSwitchToCampaignToast: "Alterado para configuração de campanhas",
  setupYoullNeedPrefix: "Você vai precisar de",
  testContactActionLabel: "Adicionar contato de teste",
  testContactAddedToast: "{email} adicionado a {list}",
  testContactButtonLabel: "Adicionar contato de teste",
  testContactCreateListOption: "Criar lista “Test recipients” (opt-in simples)",
  testContactDescriptionAutoCreate:
    "O Mailquilt criará ou reutilizará uma lista “Test recipients” de opt-in simples e inscreverá este endereço imediatamente para você enviar uma campanha de teste.",
  testContactDescriptionDefault:
    "Escolha qual lista recebe este endereço para enviar uma campanha de teste agora mesmo.",
  testContactDescriptionPicker:
    "Inscreva este endereço em uma lista existente ou crie uma lista “Test recipients” de opt-in simples para enviar uma campanha de teste agora mesmo.",
  testContactEmailLabel: "Endereço de e-mail",
  testContactErrorBlocked:
    "Este endereço de e-mail está bloqueado para receber mensagens nesta organização.",
  testContactErrorFallback:
    "Não foi possível adicionar esse contato de teste. Verifique sua conexão e tente novamente.",
  testContactErrorRateLimited:
    "Muitas solicitações agora. Aguarde um instante e tente novamente.",
  testContactErrorReadOnly:
    "Esta organização é somente leitura. Peça a um proprietário ou admin para verificar a cobrança.",
  testContactListDoubleOptIn: "{name} (opt-in duplo)",
  testContactListLabel: "Lista",
  testContactListsFailedDescription: "Verifique sua conexão e tente novamente.",
  testContactListsFailedTitle: "Não foi possível carregar suas listas",
  testContactListsLoading: "Carregando listas…",
  testContactTitle: "Adicionar contato de teste",
} as const satisfies HomeAuthMessages;
