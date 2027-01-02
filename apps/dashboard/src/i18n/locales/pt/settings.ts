import type { SettingsMessages } from "../en/settings.ts";

export const ptSettings = {
  addressChecksAbout:
    "A verificação de sintaxe está sempre ativa. Nunca sonda servidores SMTP de destinatários na porta 25.",
  addressChecksLoadFailed:
    "Não foi possível carregar as configurações de verificação de endereços",
  addressChecksLoading: "Carregando verificações de endereços",
  addressChecksTitle: "Verificações integradas de endereços",
  aiWritingAbout:
    "Ajuda opcional de escrita nos editores visuais usando a própria chave API da sua organização.",
  aiWritingTitle: "Assistente de escrita com IA",
  apiKeysAbout:
    "Tokens Bearer com escopo (600 req/min) para sincronizar contatos, listas e campanhas. As chaves não expiram até serem revogadas.",
  apiKeysCopyKeyAction: "Copiar chave",
  apiKeysCreateAction: "Criar chave API",
  apiKeysDismissAction: "Fechar",
  apiKeysEmptyActiveTitle: "Nenhuma chave API ativa",
  apiKeysEmptyDescription:
    "Crie um token Bearer com escopo para integrar o Mailquilt ao seu backend.",
  apiKeysEmptyTitle: "Ainda não há chaves API",
  apiKeysLoadFailed: "Não foi possível carregar as chaves API",
  apiKeysLoading: "Carregando chaves API",
  apiKeysRestrictedDescription:
    "Apenas proprietários e administradores da organização podem ver ou gerenciar chaves API.",
  apiKeysRestrictedTitle: "Chaves API restritas",
  apiKeysRevokedSummary: "Chaves revogadas ({count})",
  archiveAbout:
    "Publique campanhas enviadas selecionadas em um arquivo web com feed RSS. Desativado por padrão; o HTML arquivado é isolado com Content-Security-Policy: sandbox.",
  archiveAboutShort:
    "Publique campanhas enviadas selecionadas em um arquivo web com feed RSS. Desativado por padrão.",
  archiveDescriptionLabel: "Descrição do arquivo (opcional)",
  archiveEnableHelp:
    "Apenas campanhas enviadas que você publicar explicitamente aparecem publicamente.",
  archiveEnableLabel: "Ativar arquivo web público e feed RSS",
  archiveEnabledAt: "Ativo em /archive/{slug}",
  archiveReadOnlyNote:
    "Apenas um proprietário ou administrador pode alterar as configurações do arquivo público.",
  archiveRssUrlLabel: "URL do feed RSS 2.0",
  archiveSlugLabel: "Slug do arquivo",
  archiveTitle: "Arquivo web público",
  archiveTitleLabel: "Título do arquivo (opcional)",
  archiveTurnedOff: "O arquivo web público está desativado.",
  archiveUrlLabel: "URL do arquivo público",
  billingAddOnsTitle: "Complementos",
  billingAllowanceReachedDesc:
    "Você já enviou {sent} e-mails neste período de cobrança, atingindo a franquia mensal de {allowance}. O início e o agendamento de novas campanhas ficarão pausados enquanto e-mails transacionais e automações ativas continuam na margem de 10% até {buffer} e-mails até o próximo período.",
  billingBannerAddBurst: "Adicionar pacote +1M",
  billingBannerAddExtraOrgs: "Adicionar organizações extras",
  billingBannerAddVolume: "Adicionar bloco 10M",
  billingBannerChoosePaidPlan: "Escolher um plano pago",
  billingBannerDeletionPrefix: " e os dados serão excluídos em ",
  billingBannerDismissUsage: "Dispensar aviso de uso",
  billingBannerExtend7Days: "Estender 7 dias",
  billingBannerExtendErrorFallback:
    "O Mailquilt não conseguiu estender seu teste. Verifique sua conexão e tente novamente.",
  billingBannerExtendErrorTitle: "Não foi possível estender o teste",
  billingBannerExtendedToastDesc: "Seu teste agora termina em {date}.",
  billingBannerExtendedToastTitle: "Teste estendido por 7 dias",
  billingBannerExtending: "Estendendo…",
  billingBannerFeedbackLink: "conte por que você não fez upgrade",
  billingBannerOrgReadOnlyDesc:
    "Esta organização excede o limite do plano da conta de faturamento. Envios e alterações ficam pausados até que o proprietário atualize o plano ou remova as organizações excedentes.",
  billingBannerOrgReadOnlyTitle: "Esta organização está em somente leitura",
  billingBannerOverOrgLimitDesc:
    "Envios e alterações ficam pausados para organizações acima do seu limite de {limit} organizações até que você adicione organizações extras em Faturamento ou remova as excedentes.",
  billingBannerOverOrgLimitTitleMany:
    "{count} organizações estão acima do limite do plano e em somente leitura",
  billingBannerOverOrgLimitTitleOne:
    "1 organização está acima do limite do plano e em somente leitura",
  billingBannerReviewBilling: "Revisar faturamento",
  billingBannerTrialEndedEligibleMiddle:
    ". Você ainda não enviou nenhum e-mail, então pode estender uma vez por 7 dias, ",
  billingBannerTrialEndedExportLink: "exportar contatos",
  billingBannerTrialEndedMemberAsk:
    "Peça ao proprietário da conta de faturamento para escolher um plano.",
  billingBannerTrialEndedMemberTitle:
    "O teste gratuito de 14 dias da sua organização terminou",
  billingBannerTrialEndedOr: " ou ",
  billingBannerTrialEndedOwnerResumePrefix:
    "Escolha um plano para manter seus dados e retomar os envios, ou ",
  billingBannerTrialEndedOwnerTitle: "Seu teste gratuito de 14 dias terminou",
  billingBannerTrialEndedSendingPaused: "Os envios estão pausados",
  billingBannerTrialEndedSharedTitle:
    "O teste gratuito de 14 dias desta conta de faturamento terminou ({count} organizações)",
  billingBannerTrialEndingEligibleDesc:
    "Você ainda não enviou nenhum e-mail, então pode estender uma vez por 7 dias ou escolher um plano para continuar enviando.",
  billingBannerTrialEndingMemberDesc:
    "Peça ao proprietário da conta de faturamento para escolher um plano e continuar enviando.",
  billingBannerTrialEndingOwnerDesc:
    "Escolha um plano para continuar enviando após o teste.",
  billingBannerTrialEndsManyDays: "Seu teste termina em {days} dias",
  billingBannerTrialEndsOneDay: "Seu teste termina em 1 dia",
  billingBannerTrialEndsToday: "Seu teste termina hoje",
  billingBannerUpdatePayment: "Atualizar pagamento",
  billingBannerUpgradePro: "Fazer upgrade para Pro",
  billingBetaPlanName: "Beta (cortesia)",
  billingBurstDesc:
    "Cada pacote adiciona 1.000.000 e-mails/mês por US$ 25/mês (US$ 250/ano), com cobrança proporcional pela Creem.",
  billingBurstErrorFallback:
    "O Mailquilt não conseguiu atualizar os pacotes extras. Verifique sua conexão e tente novamente.",
  billingBurstLabel: "Pacotes extras de 1M",
  billingBurstSaveAction: "Salvar pacotes",
  billingBurstStepperDescUnverified:
    "Adiciona 1.000.000 e-mails/mês por pacote (até 10.000.000/mês sem verificação).",
  billingBurstStepperDescVerified:
    "Número de pacotes adicionais de 1M/mês acima da sua franquia de {base}.",
  billingBurstTitle: "Volume extra de envio (pacotes +1M)",
  billingBurstUpdatedToastTitle: "Capacidade extra atualizada",
  billingCancelSubscriptionAction: "Cancelar assinatura",
  billingChangePlanAction: "Alterar plano",
  billingChoosePlanTitle: "Escolher um plano",
  billingColOrganization: "Organização",
  billingColPerOrgShare: "Uso por org.",
  billingColPoolShare: "Uso do pool",
  billingColSentThisPeriod: "Enviados no período",
  billingContinueCheckoutAction: "Continuar para pagamento",
  billingDialogAddOnNote:
    "Organizações extras, pacotes +1M ou blocos +10M podem ser adicionados após o pagamento em Complementos.",
  billingDialogChangeDesc:
    "As alterações valem imediatamente e são proporcionais pela Creem.",
  billingDialogCheckoutDesc:
    "Escolha um plano hospedado e a periodicidade. Você concluirá o pagamento na Creem.",
  billingDialogCheckoutErrorFallback:
    "O Mailquilt não conseguiu iniciar o pagamento. Verifique sua conexão e tente novamente.",
  billingDialogCheckoutTotalLabel: "Total no pagamento",
  billingDialogDoneAction: "Concluir",
  billingDialogInvalidCheckoutLink:
    "O Mailquilt recebeu um link de pagamento inválido do provedor de faturamento.",
  billingDialogNewTotalLabel: "Novo total",
  billingDialogOrgLimitError:
    "Esta conta de faturamento tem {count} organizações, acima do limite de {limit} organizações do plano {plan}.",
  billingDialogUpdatePlanAction: "Atualizar plano",
  billingDialogUpdatePlanErrorFallback:
    "O Mailquilt não conseguiu atualizar seu plano. Verifique sua conexão e tente novamente.",
  billingDialogUpdatedPlanToast: "Plano atualizado",
  billingEmailsPerMonth: "{count} e-mails/mês",
  billingEmptyDescription:
    "Esta organização não está vinculada a uma conta de faturamento hospedada.",
  billingEmptyTitle: "Sem conta de faturamento",
  billingExportContactsAction: "Exportar contatos",
  billingExportDataTitle: "Exportar seus dados",
  billingExtraOrgsDescMany:
    "{plan} inclui {base} organizações isoladas. Adicione ou remova organizações extras por US$ 15/mês (US$ 150/ano) cada, com cobrança proporcional pela Creem.",
  billingExtraOrgsDescOne:
    "{plan} inclui {base} organização isolada. Adicione ou remova organizações extras por US$ 15/mês (US$ 150/ano) cada, com cobrança proporcional pela Creem.",
  billingExtraOrgsErrorFallback:
    "O Mailquilt não conseguiu atualizar as organizações extras. Verifique sua conexão e tente novamente.",
  billingExtraOrgsSaveAction: "Salvar organizações",
  billingExtraOrgsStepperDescMinMany:
    "Você tem atualmente {count} organizações, portanto são necessárias pelo menos {min} organizações extras.",
  billingExtraOrgsStepperDescMinOne:
    "Você tem atualmente {count} organizações, portanto é necessária pelo menos {min} organização extra.",
  billingExtraOrgsStepperDescUsage:
    "Usando atualmente {count} de {limit} organizações incluídas.",
  billingExtraOrgsTitle: "Organizações extras",
  billingExtraOrgsTotalLabel: "Total de organizações",
  billingExtraOrgsTotalValue: "{total} ({base} base + {extra} extras)",
  billingExtraOrgsUpdatedToastDesc: "{total} organizações incluídas no total",
  billingExtraOrgsUpdatedToastTitle: "Organizações extras atualizadas",
  billingExtraOrgsWarnBelowMinMany:
    "Você tem atualmente {count} organizações, o que excede o limite de {limit} organizações. Mantenha pelo menos {min} organizações extras.",
  billingExtraOrgsWarnBelowMinOne:
    "Você tem atualmente {count} organizações, o que excede o limite de {limit} organizações. Mantenha pelo menos {min} organização extra.",
  billingHeaderDescOwner:
    "Plano, pool compartilhado de envios e saúde das organizações na sua conta {plan}.",
  billingHeaderDescSingle:
    "Plano, franquia mensal de envios e faturas da conta de faturamento vinculada a esta organização.",
  billingHealthLoadFailed: "Não foi possível carregar a saúde das organizações",
  billingHealthLoading: "Carregando saúde das organizações",
  billingHealthRegionLabel: "Saúde das organizações",
  billingIntervalAnnual: "Anual (2 meses grátis)",
  billingIntervalLegend: "Intervalo de cobrança",
  billingIntervalMonthly: "Mensal",
  billingLoadFailed: "Não foi possível carregar os detalhes de faturamento",
  billingLoading: "Carregando faturamento",
  billingMonthlyAllowanceLabel: "Franquia mensal",
  billingMonthlySendsAbout:
    "Envios aceitos de campanhas, automações, e-mails transacionais e confirmações. Envios de teste não contam.",
  billingMonthlySendsTitle: "Envios mensais",
  billingNeedsOrgDesc:
    "O faturamento pertence à conta de faturamento da sua organização. Crie primeiro uma organização em Início.",
  billingNoCardOnFile: "Sem cartão cadastrado",
  billingOpenPortalAction: "Abrir portal de faturamento",
  billingOpeningPortal: "Abrindo portal…",
  billingPaymentInvoicesAbout:
    "Métodos de pagamento, dados fiscais e recibos em PDF são gerenciados pela Creem, nosso merchant of record.",
  billingPaymentInvoicesTitle: "Pagamento e faturas",
  billingPlanAboutBeta:
    "Esta conta de faturamento possui acesso beta cortesia gerenciado pela equipe Mailquilt.",
  billingPlanAboutShared:
    "Seu plano hospedado e ciclo de cobrança para todas as organizações desta conta.",
  billingPlanAboutSingle:
    "Seu plano hospedado e ciclo de cobrança para esta organização.",
  billingPlanAboutTrial:
    "Seu teste hospedado de 14 dias sem cartão. Todos os recursos principais estão incluídos.",
  billingPlanTitle: "Plano",
  billingQuotaClearedToast:
    "Cotas mensais de envio removidas para {organization}.",
  billingQuotaDescription:
    "Limites rígidos interrompem envios de uma organização sem afetar as demais.",
  billingQuotaHardDesc:
    "Interrompe envios de campanhas e transacionais desta organização ao atingir o limite. Deixe em branco para usar o pool compartilhado.",
  billingQuotaHardLabel: "Limite mensal rígido",
  billingQuotaHardPlaceholder: "ex.: 50000",
  billingQuotaPoolLabel: "pool {plan}",
  billingQuotaSaveAction: "Salvar cota",
  billingQuotaSaveErrorFallback:
    "Não foi possível salvar a cota mensal de envio. Tente novamente.",
  billingQuotaSaving: "Salvando cota…",
  billingQuotaSentSummary:
    "{sent} enviados este mês ({remaining} de {allowance} restantes no {pool})",
  billingQuotaSoftDesc:
    "Envia um e-mail ao proprietário da conta de faturamento por período. Não bloqueia envios.",
  billingQuotaSoftLabel: "Limite mensal de alerta",
  billingQuotaSoftPlaceholder: "ex.: 40000",
  billingQuotaTitle: "Cota mensal de envio",
  billingQuotaUpdatedToast:
    "Cota mensal de envio atualizada para {organization}.",
  billingReactivateAction: "Reativar plano",
  billingReactivateTitle: "Reativar",
  billingRegionLabel: "Faturamento",
  billingRowGracePeriod: "Período de carência",
  billingRowOrganizations: "Organizações",
  billingRowPayment: "Pagamento",
  billingRowPlan: "Plano",
  billingRowSendAllowance: "Franquia de envio",
  billingRowTotal: "Total",
  billingRowTrialEnds: "Fim do teste",
  billingSendCapUpdatedDesc:
    "O limite mensal de envio agora é de {count} e-mails/mês",
  billingSoftBufferReachedDesc:
    "Você já enviou {sent} e-mails neste período, atingindo ou superando a margem de {buffer} ({allowance} de franquia + 10% de margem). Campanhas novas ou agendadas, e-mails transacionais, automações ativas e confirmações de duplo opt-in ficarão bloqueados até o próximo período.",
  billingStartingCheckout: "Iniciando pagamento…",
  billingStatusPastDue: "Em atraso",
  billingStatusReadOnly: "Somente leitura",
  billingStepperDecreaseAria: "Diminuir {label}",
  billingStepperIncreaseAria: "Aumentar {label}",
  billingSwitchAnnualAction: "Mudar para anual (2 meses grátis)",
  billingTabPlanAndBilling: "Plano e faturamento",
  billingTrialPlanName: "Teste grátis de 14 dias",
  billingTwoFactorDefaultDetail:
    "Esta conta de faturamento inclui uma organização que exige autenticação em dois fatores. Configure 2FA na sua conta para continuar.",
  billingTwoFactorRequiredBy: "Exigido por {organization}. {detail}",
  billingUpdatedTotalLabel: "Total atualizado",
  billingUsageByOrgTitle: "Uso por organização",
  billingViewCampaignReportsAction: "Ver relatórios de campanhas",
  billingViewPastInvoicesAction: "Ver faturas anteriores",
  billingViewSuppressionsAction: "Ver supressões",
  billingVolumeDesc:
    "Cada bloco extra adiciona 10.000.000 e-mails/mês por US$ 150/mês (US$ 1.500/ano), com cobrança proporcional pela Creem.",
  billingVolumeErrorFallback:
    "O Mailquilt não conseguiu atualizar os blocos de volume. Verifique sua conexão e tente novamente.",
  billingVolumeLabel: "Blocos extras de 10M",
  billingVolumeSaveAction: "Salvar volume",
  billingVolumeStepperDescUnverified:
    "A verificação de alto volume é necessária para manter ou adicionar blocos +10M. Defina 0 para remover os blocos existentes.",
  billingVolumeStepperDescVerified:
    "Número de blocos adicionais de 10M/mês acima da sua franquia de {base}.",
  billingVolumeTitle: "Volume extra de envio (blocos +10M)",
  billingVolumeUpdatedToastTitle: "Capacidade de volume atualizada",
  billingWhenTrialEndsTitle: "Quando o teste termina",
  brandKitAccentColorLabel: "Cor de destaque",
  brandKitAddLink: "Adicionar link",
  brandKitBackgroundColorLabel: "Cor de fundo",
  brandKitFontStackLabel: "Fonte dos e-mails",
  brandKitFooterLineLabel: "Linha de rodapé da marca (opcional)",
  brandKitGuardrailsAbout:
    "Verifica e-mails visuais em relação às suas cores e fontes antes do envio, com correções reversíveis em um clique.",
  brandKitGuardrailsTitle: "Regras de marca",
  brandKitIdentityAbout:
    "Aplicada como padrão em e-mails Markdown e modelos visuais. Cores hex de 6 dígitos e links com https://.",
  brandKitIdentityTitle: "Identidade da marca",
  brandKitLogoUrlLabel: "URL do logotipo (opcional)",
  brandKitPreviewTitle: "Pré-visualização ao vivo",
  brandKitPrimaryColorLabel: "Cor principal",
  brandKitRemoveLink: "Remover link",
  brandKitResetDefaults: "Restaurar padrões",
  brandKitSocialLinksLabel: "Links sociais ({count}/{max})",
  brandKitTextColorLabel: "Cor do texto",
  cloneAutomationAction: "Clonar automação",
  cloneAutomationBusy: "Clonando automação…",
  cloneAutomationDesc:
    "Crie uma cópia em rascunho desta automação em outra organização que você gerencia.",
  cloneAutomationHelper:
    "Clonada como rascunho sem execuções ativas. Listas, tags e campos correspondentes são remapeados automaticamente; imagens são copiadas para o destino.",
  cloneChipAdminRequired: "Requer admin",
  cloneChipDifferentAccount: "Outra conta",
  cloneChipNotEligible: "Não elegível",
  cloneCopiedHeading: "Copiado para o destino ({count})",
  cloneDestinationCount: "{count} organizações",
  cloneDestinationFilteredCount: "{filtered} de {total}",
  cloneDestinationLabel: "Organização de destino",
  cloneDestinationListAria: "Organizações de destino",
  cloneDoneAutomationAttention:
    "“{name}” foi salva como rascunho sem execuções ativas. Revise os itens abaixo antes de ativá-la.",
  cloneDoneAutomationClean:
    "“{name}” foi salva como rascunho sem execuções ativas. Nenhuma referência precisa de atenção.",
  cloneDoneSegmentAttention:
    "“{name}” foi copiado para {organization}. Revise as regras abaixo antes de usá-lo em uma campanha.",
  cloneDoneSegmentClean:
    "“{name}” foi copiado e está pronto para uso. Nenhuma referência precisa de atenção.",
  cloneDoneTemplateAttention:
    "“{name}” foi salvo como modelo em rascunho. Revise os itens abaixo antes de publicar.",
  cloneDoneTemplateClean:
    "“{name}” foi salvo como modelo em rascunho e está pronto para edição. Nenhuma referência precisa de atenção.",
  cloneEmptyDescription:
    "Você precisa de permissão de Administrador ou Proprietário em pelo menos outra organização para clonar aqui. Crie outra organização ou peça a um proprietário para atualizar sua função.",
  cloneEmptyTitle: "Nenhuma organização de destino elegível",
  cloneErrorFallback:
    "O Mailquilt não conseguiu clonar este item agora. Verifique sua conexão e tente novamente.",
  cloneErrorNotFound:
    "{target} não está mais acessível. Escolha outra organização.",
  cloneErrorReadOnly:
    "{target} está em somente leitura devido ao faturamento. Atualize o faturamento antes de clonar aqui.",
  cloneErrorRole:
    "Sua função em {target} mudou. É necessário acesso de administrador ou proprietário para clonar aqui.",
  cloneErrorStorage:
    "O armazenamento de imagens está temporariamente indisponível. Tente clonar novamente em breve.",
  cloneErrorSuspended:
    "{target} está suspensa e não pode receber itens clonados.",
  cloneErrorTwoFactor:
    "{target} exige autenticação em dois fatores. Configure 2FA na sua conta antes de clonar aqui.",
  cloneFilterAria: "Filtrar organizações",
  cloneFilterPlaceholder: "Filtrar organizações…",
  cloneMatchedAutoHeading: "Associado automaticamente ({count})",
  cloneNeedsAttentionHeading: "Precisa de atenção ({count})",
  cloneNoFilterMatches: "Nenhuma organização corresponde ao filtro.",
  cloneOpenInOrgAction: "Abrir em {organization}",
  cloneSegmentAction: "Clonar segmento",
  cloneSegmentBusy: "Clonando segmento…",
  cloneSegmentDesc:
    "Crie uma cópia deste segmento em outra organização que você gerencia.",
  cloneSegmentHelper:
    "Listas, tags e campos personalizados correspondentes são remapeados automaticamente. Regras sem correspondência são limpas para revisão.",
  cloneStatusCopied: "Copiado",
  cloneStatusPreserved: "Preservado",
  cloneStatusRemapped: "Remapeado",
  cloneStayHereAction: "Ficar aqui",
  cloneTemplateAction: "Clonar modelo",
  cloneTemplateBusy: "Clonando modelo…",
  cloneTemplateDesc:
    "Crie uma cópia em rascunho deste modelo em outra organização que você gerencia.",
  cloneTemplateHelper:
    "Clonado como rascunho não publicado. Regiões de marca bloqueadas permanecem preservadas e imagens internas são copiadas para o destino.",
  cloneTitleDone: "Clonado para {organization}",
  cloneTitleFallback: "Clonar para outra organização",
  cloneTitleItem: "Clonar “{name}”",
  cloneUnsavedNotice:
    "Clona a última versão salva. Salve primeiro para incluir alterações não salvas.",
  cloudflareAddCnameVerifyAction: "Adicionar CNAME e verificar",
  cloudflareBadgeAlreadySet: "Já configurado",
  cloudflareBadgeCreate: "Criar (somente DNS)",
  cloudflareBadgeSkip: "Ignorar",
  cloudflareCheckDnsNowAction: "Verificar DNS agora",
  cloudflareClearPreviewAction: "Limpar prévia",
  cloudflareCnameAddedToastDesc:
    "CNAME adicionado em {zone}. O Mailquilt verificará o DNS automaticamente.",
  cloudflareCnameAddedToastTitle: "CNAME adicionado ao Cloudflare",
  cloudflareCnameDialogDesc:
    "Adicione o registro CNAME para {domain} com um token de uso único. O Mailquilt nunca salva este token, define o registro como somente DNS e nunca sobrescreve conflitos existentes.",
  cloudflareCreateTokenLink: "Criar token de uso único no Cloudflare",
  cloudflareDnsAddRecordMany: "Adicionar {count} registros",
  cloudflareDnsAddRecordOne: "Adicionar 1 registro",
  cloudflareDnsDialogDescNonSes:
    "Adicione o registro DMARC do Mailquilt para {domain} no Cloudflare com um token de uso único. O Mailquilt nunca salva este token, define tudo como somente DNS e nunca sobrescreve registros existentes; copie as chaves DKIM do seu provedor separadamente.",
  cloudflareDnsDialogDescSes:
    "Adicione os registros DNS ausentes para {domain} no Cloudflare com um token de uso único. O Mailquilt nunca salva este token, define tudo como somente DNS e nunca sobrescreve registros DMARC, SPF ou MX existentes.",
  cloudflareDnsDialogTitle: "Adicionar registros ao Cloudflare",
  cloudflareDnsDmarcLegend: "Política DMARC (ao criar um novo registro)",
  cloudflareDnsDmarcNoneDesc:
    "v=DMARC1; p=none. Início seguro que não coloca em quarentena e-mails corporativos existentes.",
  cloudflareDnsDmarcNoneLabel: "Apenas monitorar (início seguro recomendado)",
  cloudflareDnsDmarcQuarantineDesc:
    "v=DMARC1; p=quarantine. Pede às caixas de entrada para enviar e-mails que falharem para spam.",
  cloudflareDnsDmarcQuarantineLabel:
    "Colocar em quarentena e-mails que falharem",
  cloudflareDnsDomainNotFound: "Este domínio não existe mais.",
  cloudflareDnsNoChangesToastDesc:
    "Nenhum novo registro foi necessário em {zone}.",
  cloudflareDnsNoChangesToastTitle: "Nenhuma alteração DNS necessária",
  cloudflareDnsPlannedChangesZone: "Alterações previstas para a zona {zone}",
  cloudflareDnsPriority: "Prioridade {priority}",
  cloudflareDnsRecheckAction: "Verificar DNS novamente",
  cloudflareDnsUpdatedToastDescMany:
    "{count} registros DNS adicionados em {zone} e {domain} verificado novamente.",
  cloudflareDnsUpdatedToastDescOne:
    "1 registro DNS adicionado em {zone} e {domain} verificado novamente.",
  cloudflareDnsUpdatedToastTitle: "DNS do Cloudflare atualizado",
  cloudflareErrorFallback:
    "O Mailquilt não conseguiu acessar o Cloudflare DNS. Verifique o token e tente novamente.",
  cloudflareErrorInsufficientRole:
    "Apenas um proprietário ou administrador pode atualizar o Cloudflare DNS.",
  cloudflareErrorPublicPagesRequired:
    "Salve primeiro um domínio de páginas públicas e tente novamente.",
  cloudflareErrorTrackingRequired:
    "Salve primeiro um domínio de rastreamento e tente novamente.",
  cloudflareNoChangesToastDesc:
    "Nenhum novo registro foi adicionado em {zone}.",
  cloudflareNoChangesToastTitle: "Nenhuma alteração DNS feita",
  cloudflareOpensNewTabSr: " (abre em nova aba)",
  cloudflarePlannedChangeZone: "Alteração prevista para a zona {zone}",
  cloudflarePreviewChangesAction: "Pré-visualizar alterações",
  cloudflareRequestFailedTitle: "Falha na solicitação ao Cloudflare DNS",
  cloudflareTargetPrefix: "Destino: ",
  cloudflareTokenHelp:
    "Pré-seleciona Zone Read e DNS Edit. Você pode revogá-lo no Cloudflare logo após esta etapa.",
  cloudflareTokenLabel: "Token API do Cloudflare de uso único",
  cloudflareTokenPlaceholder: "Colar token",
  cloudflareTokenRequiredError: "Cole um token API do Cloudflare de uso único.",
  cloudflareTokenShowLabel: "Mostrar token",
  cloudflareTrackingVerifiedToast: "Domínio de rastreamento verificado",
  consentAdminManaged: "Gerenciado por admin",
  consentCopiedSecretToast: "Segredo de assinatura copiado",
  consentCopiedUrlToast: "URL do endpoint de revogação copiada",
  consentCopySecretAction: "Copiar segredo",
  consentCopySecretFailed:
    "Não foi possível copiar o segredo de assinatura. Selecione manualmente.",
  consentCopyUrlFailed: "Não foi possível copiar a URL. Selecione manualmente.",
  consentCopyUrlLabel: "Copiar URL",
  consentEndpointHelp:
    "Aceita solicitações assinadas com HMAC-SHA256 (x-mailquilt-signature e x-mailquilt-timestamp) ou uma chave API com escopo contacts:write.",
  consentEndpointLabel: "Endpoint de revogação do Consent Manager",
  consentLoadFailedTitle:
    "Não foi possível carregar o status do segredo de assinatura",
  consentLoadingStatusAria: "Carregando status do webhook do Consent Manager",
  consentLoadingStatusText: "Carregando status do segredo de assinatura…",
  consentNewSecretNote:
    "Copie este segredo de assinatura agora. O Mailquilt não o mostrará novamente.",
  consentNewSecretTitle: "Novo segredo de assinatura do Consent Manager",
  consentReadOnlyNote:
    "Apenas proprietários e administradores podem ver ou rotacionar o segredo de assinatura do Consent Manager.",
  consentRotateAction: "Rotacionar segredo",
  consentRotateDialogDesc:
    "A rotação gera um novo segredo imediatamente. Qualquer Consent Manager usando o segredo anterior receberá 401 até ser atualizado.",
  consentRotateDialogTitle:
    "Rotacionar segredo de assinatura do Consent Manager?",
  consentRotateErrorFallback:
    "O Mailquilt não conseguiu rotacionar o segredo de assinatura. Verifique sua conexão e tente novamente.",
  consentRotateErrorRole:
    "Apenas um proprietário ou administrador pode rotacionar o segredo de assinatura do Consent Manager.",
  consentRotatedToast: "Segredo de assinatura do Consent Manager rotacionado",
  consentRotating: "Rotacionando…",
  consentSecretSetSr:
    "Segredo de assinatura do Consent Manager definido ({prefix})",
  consentSigningSecretHelp:
    "Os segredos são criptografados em repouso e exibidos apenas uma vez na rotação.",
  consentSigningSecretLabel: "Segredo de assinatura",
  consentWebhookLabel: "Webhook do Consent Manager",
  domainsAddAction: "Adicionar domínio",
  domainsAddPageDescription:
    "O Mailquilt mostra os registros DNS necessários e os verifica assim que o domínio é adicionado.",
  domainsAddPageTitle: "Adicionar domínio",
  domainsAddSectionDkimTitle: "Seletores DKIM",
  domainsAddSectionDomainTitle: "Domínio",
  domainsAdminRequiredTitle: "Acesso de administrador necessário",
  domainsCheckNow: "Verificar agora",
  domainsChecking: "Verificando…",
  domainsColActions: "Ações",
  domainsColDomain: "Domínio",
  domainsColLastChecked: "Última verificação",
  domainsColStatus: "Status",
  domainsEditAddSelectorAction: "Adicionar outro seletor",
  domainsEditDescription:
    "Atualize os seletores DKIM ou o return path de {domain}. Salvar limpa a verificação anterior e verifica o DNS novamente.",
  domainsEditDuplicateSelectorError: "Informe cada seletor apenas uma vez.",
  domainsEditErrorFallback:
    "O Mailquilt não conseguiu atualizar {domain}. Verifique sua conexão e tente novamente.",
  domainsEditErrorRole:
    "Apenas um proprietário ou administrador da organização pode editar um domínio.",
  domainsEditMaxSelectorsNote: "Um domínio pode ter até {max} seletores.",
  domainsEditRemoveSelectorAria: "Remover seletor {index}",
  domainsEditReturnPathHelp: "Deixe vazio para remover o return path.",
  domainsEditReturnPathLabel: "Domínio de return path (opcional)",
  domainsEditSelectorHelp: "Apenas a parte antes de ._domainkey. {examples}",
  domainsEditSelectorLabel: "Seletor {index}",
  domainsEditTitle: "Editar {domain}",
  domainsEditTooLongError:
    "Este domínio e seus seletores são longos demais para consulta DNS.",
  domainsEditUpdatedRecheckedDesc:
    "Os registros DNS foram verificados novamente.",
  domainsEditUpdatedRetryDesc:
    "Alterações salvas. Abra o domínio para tentar verificar o DNS novamente.",
  domainsEditUpdatedToastTitle: "{domain} atualizado",
  domainsEmptyDescriptionAdmin:
    "Adicione o domínio de envio das suas campanhas, como news@suamarca.com. O Mailquilt mostra e verifica os registros DNS necessários.",
  domainsEmptyDescriptionMember:
    "Peça a um administrador ou proprietário da organização para adicionar o domínio de envio.",
  domainsEmptyTitle: "Ainda não há domínios",
  domainsGoToDomains: "Ir para Domínios",
  domainsLoadFailed: "Não foi possível carregar os domínios",
  domainsLoading: "Carregando domínios",
  domainsMenuEditAction: "Editar domínio",
  domainsMenuMoreAria: "Mais opções para {domain}",
  domainsNeverChecked: "Nunca",
  domainsNotFoundError: "{domain} não existe mais. Alguém pode tê-lo removido.",
  domainsPageDescription:
    "As campanhas só são enviadas de domínios aqui cujos registros DKIM e DMARC passam na verificação. O Mailquilt verifica novamente antes de cada envio.",
  domainsPageTitle: "Domínios",
  domainsReadGuide: "Ler o guia",
  domainsRemoveAction: "Remover domínio",
  domainsRemoveDescription:
    "Campanhas de endereços em {domain} não podem ser enviadas nem iniciadas conforme agendado até que o domínio seja adicionado novamente. Seus registros DNS permanecem como estão.",
  domainsRemoveErrorFallback:
    "O Mailquilt não conseguiu confirmar a remoção de {domain}. Tente novamente.",
  domainsRemoveErrorRole:
    "Apenas um proprietário ou administrador da organização pode remover um domínio.",
  domainsRemoveTitle: "Remover {domain}?",
  domainsRemovedToast: "{domain} removido",
  domainsStatusBlocked: "Ainda não pode enviar",
  domainsStatusChecking: "Verificando registros DNS…",
  domainsStatusReady: "Pronto",
  domainsStatusUnchecked: "Ainda não verificado",
  domainsStatusWarningMany: "Pronto, com {count} avisos",
  domainsStatusWarningOne: "Pronto, com 1 aviso",
  incomingWebhooksAbout:
    "Receba webhooks JSON assinados para adicionar contatos, inscrevê-los em listas, aplicar tags ou registrar eventos.",
  incomingWebhooksAddAction: "Adicionar webhook de entrada",
  incomingWebhooksEmptyDescription:
    "Conecte Typeform, Tally, Cal.com, Calendly ou qualquer app que envie JSON assinado para adicionar contatos e registrar eventos.",
  incomingWebhooksEmptyTitle: "Ainda não há webhooks de entrada",
  incomingWebhooksLoadFailed:
    "Não foi possível carregar os webhooks de entrada",
  incomingWebhooksLoading: "Carregando webhooks de entrada",
  incomingWebhooksRestrictedDescription:
    "Apenas proprietários e administradores da organização podem ver ou gerenciar webhooks de entrada.",
  incomingWebhooksRestrictedTitle: "Webhooks de entrada restritos",
  instanceAccountEmailsTitle: "E-mails da conta",
  instanceAdminReadyTitle: "Sua conta de administrador está pronta",
  instanceBillingAccountsAbout:
    "Contas de faturamento hospedadas nesta instância. Conceda acesso beta, defina limites beta ou aprove volumes acima de 10 M/mês.",
  instanceBillingAccountsTitle: "Contas de faturamento",
  instanceContinueToHome: "Continuar para Início",
  instanceGoToHome: "Ir para Início",
  instanceLoadFailed: "Não foi possível carregar as configurações da instância",
  instanceLoading: "Carregando configurações da instância",
  instanceNotAdminDescription:
    "Apenas quem administra esta instância do Mailquilt pode ver ou alterar suas configurações.",
  instanceOrgsClearFilters: "Limpar filtros",
  instanceOrgsFilterStatusLabel: "Filtrar organizações por status",
  instanceOrgsNoMatchesDescription:
    "Nenhuma organização corresponde à sua busca ou filtro de status.",
  instanceOrgsNoMatchesTitle: "Nenhuma organização encontrada",
  instanceOrgsSearchLabel: "Pesquisar organizações",
  instanceOrgsSearchPlaceholder: "Nome, ID org_ ou domínio de rastreamento",
  instanceOrgsSuspendAction: "Suspender",
  instanceOrgsSuspendedChip: "Suspensa",
  instanceOrgsTitle: "Organizações",
  instanceOrgsUnsuspendAction: "Reativar",
  instanceOrgsUnsuspending: "Reativando…",
  instancePageDescription:
    "Aplicam-se a todos nesta instância do Mailquilt. Apenas você pode vê-las como administrador.",
  instancePageTitle: "Configurações da instância",
  instanceReadinessAbout:
    "Verificações operacionais para esta instalação auto-hospedada.",
  instanceReadinessEnabled: "Ativado",
  instanceReadinessNotSet: "Não definido",
  instanceReadinessOptional: "Opcional",
  instanceReadinessReady: "Pronto",
  instanceReadinessReminder: "Lembrete",
  instanceReadinessSyncNeeded: "Sincronização necessária",
  instanceReadinessTemplateUploads: "Envio de imagens em modelos",
  instanceReadinessTitle: "Prontidão da instância",
  instanceSaveProvider: "Salvar provedor",
  instanceSendTestEmail: "Enviar e-mail de teste",
  instanceSignUpAbout:
    "Qualquer pessoa com conta pode entrar. Aqui você decide quem pode criar uma.",
  instanceSignUpInviteOnly: "Somente por convite",
  instanceSignUpInviteOnlyDesc:
    "Apenas pessoas convidadas por um proprietário de organização podem criar uma conta.",
  instanceSignUpOpen: "Qualquer pessoa com o endereço",
  instanceSignUpOpenDesc:
    "Qualquer pessoa que acessar {host} pode criar uma conta e suas próprias organizações.",
  instanceSignUpTitle: "Quem pode se cadastrar",
  instanceTelemetryAbout:
    "Contagens anônimas no servidor, uso de recursos e tipos de provedores ajudam a priorizar o que o Mailquilt desenvolve.",
  instanceTelemetrySwitchLabel: "Enviar telemetria anônima de uso",
  instanceTelemetryTitle: "Telemetria de uso",
  mcpAgentsTitle: "MCP e agentes",
  mcpApprovalsTitle: "Aprovações humanas pendentes",
  mcpClientsTitle: "Clientes MCP conectados",
  mcpEndpointLabel: "Endpoint MCP remoto",
  membersActiveHeading: "Membros ativos ({count})",
  membersInviteAction: "Convidar membro",
  membersLoadFailed: "Não foi possível carregar os membros",
  membersLoading: "Carregando membros",
  membersPendingEmptyDescription:
    "Os convites enviados aparecem aqui até serem aceitos ou expirarem.",
  membersPendingEmptyTitle: "Nenhum convite pendente",
  membersPendingHeading: "Convites pendentes",
  membersPendingLoadFailed: "Não foi possível carregar os convites pendentes",
  membersPendingLoading: "Carregando convites",
  orgBackToCampaign: "Voltar à campanha",
  orgCreateAction: "Criar organização",
  orgCreateBillingAvailable:
    "{count} de {limit} {orgNoun} usadas ({remaining} restantes {scope}).",
  orgCreateBillingLimitReached:
    "Você está usando {count} de {limit} {orgNoun} {scope}. {nextStep}",
  orgCreateBusy: "Criando…",
  orgCreateErrorFallback:
    "O Mailquilt não conseguiu criar a organização. Verifique sua conexão e tente novamente.",
  orgCreateGoalClientBrandsDesc: "Organizações separadas por marca.",
  orgCreateGoalClientBrandsLabel: "Marcas de clientes",
  orgCreateGoalLegend: "Com o que você está começando? (opcional)",
  orgCreateGoalMigrateDesc: "Trazer contatos de outra ferramenta.",
  orgCreateGoalMigrateLabel: "Migrar uma lista",
  orgCreateGoalNewsletterDesc: "Publicar edições recorrentes para leitores.",
  orgCreateGoalNewsletterLabel: "Iniciar uma newsletter",
  orgCreateGoalOptional: "(opcional)",
  orgCreateGoalPrompt: "Com o que você está começando?",
  orgCreateGoalTransactionalDesc:
    "Enviar recibos, redefinições e alertas via API.",
  orgCreateGoalTransactionalLabel: "API transacional",
  orgCreateHeardAboutHint:
    "Opcional. Ajuda a definir o que continuar construindo.",
  orgCreateHeardAboutLabel: "Como você conheceu o Mailquilt?",
  orgCreateHeardAboutPlaceholder: "ChatGPT, Google, GitHub ou indicação",
  orgCreateNameHint: "Geralmente o nome da marca ou da newsletter.",
  orgCreateNextStepOpenExtra:
    "Vá em Faturamento para adicionar organizações extras.",
  orgCreateNextStepOpenPaid:
    "Vá em Faturamento para escolher um plano pago com mais organizações.",
  orgCreateNextStepOpenUpgrade:
    "Vá em Faturamento para fazer upgrade e ter mais organizações.",
  orgCreateNextStepOpenUpgradeOrExtra:
    "Vá em Faturamento para fazer upgrade ou adicionar organizações extras.",
  orgCreateNextStepSupportExtra:
    "Fale com o suporte para adicionar organizações extras.",
  orgCreateNextStepSupportUpgrade:
    "Fale com o suporte para fazer upgrade ou ajustar o limite do plano.",
  orgCreateNextStepSwitchExtra:
    "{switchPhrase} para adicionar organizações extras.",
  orgCreateNextStepSwitchPaid:
    "{switchPhrase} para escolher um plano pago com mais organizações.",
  orgCreateNextStepSwitchUpgrade:
    "{switchPhrase} para fazer upgrade e ter mais organizações.",
  orgCreateNextStepSwitchUpgradeOrExtra:
    "{switchPhrase} para fazer upgrade ou adicionar organizações extras.",
  orgCreateNoticeNextStepAgencyOpen:
    "Adicione organizações extras em Faturamento para criar outra.",
  orgCreateNoticeNextStepBetaOpen:
    "Escolha um plano pago em Faturamento para criar mais.",
  orgCreateNoticeNextStepBetaSupport:
    "Fale com o suporte para ajustar o limite do plano.",
  orgCreateNoticeNextStepBetaSwitch:
    "{switchPhrase} para escolher um plano pago.",
  orgCreateNoticeNextStepUpgradeOpen:
    "Faça upgrade do plano em Faturamento para criar mais.",
  orgCreateOpenBillingAction: "Abrir faturamento",
  orgCreateReadOnlyOpenError:
    "Sua conta de faturamento está em somente leitura, então você não pode criar uma organização agora. Vá em Faturamento para escolher ou reativar um plano.",
  orgCreateReadOnlyOpenNotice:
    "Sua conta de faturamento está em somente leitura, então você não pode criar uma organização até escolher ou reativar um plano.",
  orgCreateReadOnlySupport:
    "Sua conta de faturamento está em somente leitura, então você não pode criar uma organização agora. Fale com o suporte para escolher ou reativar um plano.",
  orgCreateReadOnlySwitch:
    "Sua conta de faturamento está em somente leitura, então você não pode criar uma organização agora. {switchPhrase} para escolher ou reativar um plano.",
  orgCreateScopeBetaAvail: "no seu acesso beta",
  orgCreateScopeBetaLimit: "incluídas no seu acesso beta",
  orgCreateScopePlan: "no seu plano {plan}",
  orgCreateScopeTrialAvail: "no seu teste",
  orgCreateScopeTrialLimit: "incluídas no seu teste",
  orgCreateSwitchBillingGeneric: "Trocar organização e abrir faturamento",
  orgCreateSwitchBillingNamed: "Trocar para {organization} e abrir faturamento",
  orgCreateSwitchPhraseGeneric:
    "Troque para uma organização da sua própria conta de faturamento e abra Faturamento",
  orgCreateSwitchPhraseNamed: "Troque para {organization} e abra Faturamento",
  orgDeleteAction: "Excluir organização",
  orgDeleteTitle: "Excluir organização",
  orgDeleteWarning:
    "Esta ação não pode ser desfeita. Todos os proprietários são notificados por e-mail quando uma organização é excluída.",
  orgNameAbout:
    "Exibido no seletor lateral, rodapés de e-mail e convites da equipe.",
  orgNameFieldLabel: "Nome da organização",
  orgNameReadOnlyNote:
    "Apenas um proprietário ou administrador da organização pode renomeá-la.",
  orgNameTitle: "Nome da organização",
  orgNewDialogDescription:
    "Crie uma para cada marca ou newsletter. Contatos, campanhas e configurações de envio ficam separados.",
  orgNewDialogTitle: "Nova organização",
  orgNounMany: "organizações",
  orgNounOne: "organização",
  orgPageDescription: "Aplicam-se a todos em {organization}",
  orgPageTitle: "Configurações",
  orgPostalAbout:
    "As leis antispam exigem um endereço postal em cada e-mail de marketing, exibido ao final de cada campanha.",
  orgPostalDialogDescription:
    "As leis antispam exigem incluir um endereço postal em cada e-mail de marketing. Quebras de linha viram vírgulas no rodapé.",
  orgPostalDialogFieldHelp: "Endereço físico ou caixa postal.",
  orgPostalDialogSaveAction: "Salvar endereço postal",
  orgPostalDialogTitle: "Adicionar endereço postal",
  orgPostalEmpty: "Nenhum endereço postal definido.",
  orgPostalFieldDescription:
    "Endereço físico ou caixa postal. Quebras de linha viram vírgulas no e-mail.",
  orgPostalFieldLabel: "Endereço postal",
  orgPostalPreviewCaption: "Como cada campanha termina",
  orgPostalPreviewPlaceholder: "Seu endereço postal aparece aqui",
  orgPostalReadOnlyNote:
    "Apenas um proprietário ou administrador pode alterar o endereço postal.",
  orgPostalSaveErrorFallback:
    "O Mailquilt não conseguiu salvar o endereço postal. Verifique sua conexão e tente novamente.",
  orgPostalSavedToast: "Endereço postal salvo",
  orgPostalTitle: "Endereço postal",
  orgRecipientAbout:
    "Define o idioma e a direção do texto para rodapés de e-mail, confirmações e páginas públicas. Adicione avisos legais regionais se necessário.",
  orgRecipientGrievanceLabel:
    "Contato ou URL do responsável por reclamações (opcional)",
  orgRecipientGrievanceReadOnly:
    "Contato ou URL do responsável por reclamações",
  orgRecipientInsertImpressum: "Inserir modelo Impressum § 5 DDG",
  orgRecipientLegalFooterLabel: "Rodapé legal / Impressum",
  orgRecipientLocaleHelper:
    "Aplica-se a e-mails para destinatários e páginas públicas. Não altera o idioma do painel.",
  orgRecipientLocaleLabel: "Idioma dos destinatários",
  orgRecipientLocaleRtlHelper:
    "O layout da direita para a esquerda está ativado para rodapés, confirmações e páginas públicas.",
  orgRecipientNoLegalFooter: "Nenhum rodapé legal definido.",
  orgRecipientNotSet: "Não definido",
  orgRecipientPrivacyUrlLabel: "URL da política de privacidade (opcional)",
  orgRecipientPrivacyUrlReadOnly: "URL da política de privacidade",
  orgRecipientReadOnlyNote:
    "Apenas um proprietário ou administrador pode alterar o idioma dos destinatários e o rodapé legal.",
  orgRecipientTitle: "Idioma dos destinatários e rodapé legal",
  orgSaving: "Salvando…",
  orgTabAddressChecks: "Endereços",
  orgTabAiAgents: "IA e agentes",
  orgTabApiKeys: "Chaves API",
  orgTabBrandKit: "Kit de marca",
  orgTabGeneral: "Geral",
  orgTabIncomingWebhooks: "Webhooks entrada",
  orgTabMembers: "Membros",
  orgTabOutboundWebhooks: "Webhooks saída",
  orgTabSecurity: "Segurança",
  orgTrackingAbout:
    "Links rastreados e pixels de abertura usam este domínio em vez do endereço do app. Obrigatório em instalações hospedadas.",
  orgTrackingActionManage: "Gerenciar",
  orgTrackingActionSetUp: "Configurar domínio de rastreamento",
  orgTrackingActionVerifyDns: "Verificar DNS",
  orgTrackingActionViewDetails: "Ver detalhes",
  orgTrackingAwaitingCname: "Aguardando CNAME",
  orgTrackingDnsMismatch: "DNS incorreto",
  orgTrackingNotConfigured: "Não configurado",
  orgTrackingTitle: "Domínio de rastreamento",
  orgTrackingVerified: "Verificado",
  orgTransactionalAbout:
    "Escolha por quanto tempo o Mailquilt mantém HTML, texto puro e anexos após a entrega para reenvio de falhas. Metadados e bounces são sempre mantidos.",
  orgTransactionalDayMany: "{count} dias",
  orgTransactionalDayOne: "{count} dia",
  orgTransactionalDaysUnit: "dias",
  orgTransactionalImmediateRedact: "Remoção imediata na entrega",
  orgTransactionalReadOnlyNote:
    "Apenas um proprietário ou administrador pode alterar a retenção de conteúdo transacional.",
  orgTransactionalRetentionLabel: "Retenção do conteúdo (0–365 dias)",
  orgTransactionalRetentionShort: "Retenção do conteúdo",
  orgTransactionalTitle: "Mensagens transacionais",
  orgTwoFactorGateAccessibleNo2fa: "Ainda acessíveis sem 2FA",
  orgTwoFactorGateAlsoRequire2fa: "Também exigem 2FA",
  orgTwoFactorGateDescription:
    "Esta organização exige autenticação em dois fatores por aplicativo autenticador para sessões no navegador e concessões MCP OAuth.",
  orgTwoFactorGateLeaveAction: "Sair da organização",
  orgTwoFactorGateLeaveDesc:
    "Você perderá acesso a {organization} imediatamente. Um proprietário precisará convidá-lo novamente caso queira voltar.",
  orgTwoFactorGateLeaveErrorFallback:
    "O Mailquilt não conseguiu removê-lo desta organização. Verifique sua conexão e tente novamente.",
  orgTwoFactorGateLeaveErrorLastOwner:
    "Você não pode sair porque é o último proprietário ou titular da conta de faturamento. Configure 2FA primeiro para gerenciar a propriedade ou transferir o faturamento.",
  orgTwoFactorGateLeaveTitle: "Sair de {organization}?",
  orgTwoFactorGateLeaving: "Saindo…",
  orgTwoFactorGateLeftToast: "Você saiu de {organization}",
  orgTwoFactorGateNoOtherOrgs: "Nenhuma outra organização nesta conta",
  orgTwoFactorGateOtherOrgs: "Outras organizações",
  orgTwoFactorGateSignOut: "Sair",
  orgTwoFactorGateSignOutError:
    "Não foi possível sair. Verifique sua conexão e tente novamente.",
  orgTwoFactorGateSignedInAs: "Conectado como",
  orgTwoFactorGateStayAction: "Permanecer na organização",
  orgTwoFactorGateSwitchOrg: "Trocar organização",
  orgTwoFactorGateYourStatus: "Seu status de 2FA",
  orgsUnavailableDescription:
    "Nada mudou na sua conta. Verifique sua conexão e tente novamente.",
  orgsUnavailableTitle: "Não foi possível carregar suas organizações",
  outboundTabDeliveries: "Entregas de saída",
  outboundTabDeliveriesShort: "Entregas",
  outboundTabEndpoints: "Endpoints",
  outboundTabFailed: "Jobs com falha",
  outboundTabFailedCount: "Jobs com falha ({count})",
  outboundTabFailedShort: "Falhas",
  outboundTabFailedShortCount: "Falhas ({count})",
  outboundTabProviders: "Webhooks de provedores",
  outboundTabProvidersShort: "Provedores",
  outboundWebhooksAddAction: "Adicionar endpoint",
  outboundWebhooksEmptyDescription:
    "Envie eventos HTTPS assinados com HMAC-SHA256 para seu servidor, Zapier, Make, n8n ou Activepieces quando contatos, campanhas ou transacionais mudarem.",
  outboundWebhooksEmptyTitle: "Ainda não há webhooks de saída",
  outboundWebhooksLoadFailed: "Não foi possível carregar os webhooks de saída",
  outboundWebhooksLoading: "Carregando webhooks de saída",
  pendingInvitesAcceptAction: "Aceitar convite",
  pendingInvitesAcceptAria: "Aceitar convite para {organization}",
  pendingInvitesCreateHeading: "Ou crie sua própria organização",
  pendingInvitesCreateSubtitle:
    "Reúne contatos, campanhas e configurações de envio de uma marca.",
  pendingInvitesErrorAlreadyMember: "Você já é membro desta organização.",
  pendingInvitesErrorExpired: "Este convite expirou ou foi revogado.",
  pendingInvitesErrorFallback:
    "O Mailquilt não conseguiu aceitar este convite. Verifique sua conexão e tente novamente.",
  pendingInvitesHeadingManyPrefix: "Você tem {count} convites ",
  pendingInvitesHeadingOnePrefix: "Você tem um convite ",
  pendingInvitesHeadingTone: "pendente",
  pendingInvitesJoinErrorTitle: "Não foi possível entrar em {organization}",
  pendingInvitesJoinedToast: "Você entrou em {organization}",
  pendingInvitesJoining: "Entrando…",
  pendingInvitesRoleExpires: "{role}, expira em {date}",
  pendingInvitesSubtitle:
    "Aceite para entrar agora mesmo ou crie sua própria organização abaixo.",
  pendingInvitesWelcome: "Boas-vindas, {firstName}.",
  prefCenterAbout:
    "Controla os botões de pausa, opções de frequência de e-mails e identidade visual nas páginas públicas.",
  prefCenterBrandLogoLabel: "Logotipo do kit de marca",
  prefCenterBrandLogoSwitch:
    "Mostrar logotipo do kit de marca na central de preferências, descadastro e confirmação",
  prefCenterFrequencyLabel: "Seletor de frequência",
  prefCenterFrequencySwitch:
    "Mostrar seletor de frequência (Todas as atualizações, Resumo semanal, Destaques mensais)",
  prefCenterHidden: "Oculto",
  prefCenterSavedToast: "Configurações da central de preferências salvas",
  prefCenterShown: "Exibido",
  prefCenterSnoozeDays: "{days} dias",
  prefCenterSnoozePresets: "Opções de pausa",
  prefCenterSnoozePresetsHelp:
    "Escolha quais durações de pausa temporária aparecem na central de preferências.",
  prefCenterSnoozeRequiredError: "Escolha pelo menos uma duração de pausa.",
  prefCenterTitle: "Central de preferências",
  providersBadgeCampaignsDefault: "Padrão campanhas",
  providersBadgeDefault: "Padrão",
  providersBadgeTransactionalDefault: "Padrão transacional",
  providersBadgeTransactionalOnly: "Somente transacional",
  providersColActions: "Ações",
  providersColName: "Nome",
  providersColSecurity: "Segurança",
  providersColSendsAs: "Envia como",
  providersColServer: "Servidor",
  providersConnectAction: "Conectar provedor",
  providersConnectBusy: "Conectando…",
  providersConnectPageDescription:
    "Verifique credenciais, importe configurações de domínio automaticamente quando disponível e envie um e-mail de teste.",
  providersConnectPageTitle: "Conectar provedor",
  providersConnectedCount: "{count} conectado(s)",
  providersDeleteAction: "Excluir conexão",
  providersDeleteDescLettermint:
    "{organization} não poderá mais enviar por ela e o token API do Lettermint e o segredo de webhook salvos serão apagados. Esta ação não pode ser desfeita.",
  providersDeleteDescMailgun:
    "{organization} não poderá mais enviar por ela e a chave API e a chave de webhook salvas serão apagadas. Esta ação não pode ser desfeita.",
  providersDeleteDescNoSecret:
    "{organization} não poderá mais enviar por ela. Esta ação não pode ser desfeita.",
  providersDeleteDescPostmark:
    "{organization} não poderá mais enviar por ela e o token API do servidor e o segredo de webhook salvos serão apagados. Esta ação não pode ser desfeita.",
  providersDeleteDescSendgrid:
    "{organization} não poderá mais enviar por ela e a chave API e a chave de verificação do Event Webhook salvas serão apagadas. Esta ação não pode ser desfeita.",
  providersDeleteDescSesKey:
    "{organization} não poderá mais enviar por ela e sua chave de acesso salva será apagada. Esta ação não pode ser desfeita.",
  providersDeleteDescSmtpAuth:
    "{organization} não poderá mais enviar por ela e seu usuário e senha salvos serão apagados. Esta ação não pode ser desfeita.",
  providersDeleteErrorFallback:
    "O Mailquilt não conseguiu confirmar a exclusão de {name}. Tente novamente.",
  providersDeleteErrorNotFound:
    "Esta conexão não existe mais. Alguém pode tê-la excluído.",
  providersDeleteErrorRole:
    "Apenas um proprietário ou administrador pode excluir uma conexão de provedor.",
  providersDeleteTitle: "Excluir {name}?",
  providersDeletedToast: "{name} excluída",
  providersEditConnectionTitle: "Editar {name}",
  providersEditPageTitle: "Editar conexão",
  providersEmptyDescriptionAdmin:
    "Conecte Amazon SES, Lettermint, Mailgun, Postmark, SendGrid ou seu servidor SMTP.",
  providersEmptyDescriptionMember:
    "Peça a um administrador ou proprietário para conectar um provedor de envio.",
  providersEmptyTitle: "Nenhum provedor conectado",
  providersGoToProviders: "Ir para Provedores",
  providersLoadFailed: "Não foi possível carregar seus provedores",
  providersLoading: "Carregando provedores",
  providersMenuBounces: "Bounces e reclamações",
  providersMenuMakeCampaignDefault: "Definir como padrão para campanhas",
  providersMenuMakeTransactionalDefault:
    "Definir como padrão para transacional",
  providersPageDescription:
    "{organization} envia por estes provedores no preço direto deles. O Mailquilt nunca envia seus e-mails por conta própria.",
  providersPageTitle: "Provedores",
  providersSendTestAction: "Enviar teste",
  providersTestAcceptedPrefix: "Deve chegar a ",
  providersTestAcceptedSuffix:
    " em até um minuto, com o assunto “{subject}”. Caso não chegue, verifique a pasta de spam.",
  providersTestAcceptedTitle: "{name} aceitou o e-mail",
  providersTestCopyMessageId: "Copiar ID da mensagem",
  providersTestCredsUnreadableFix:
    "Digite novamente as credenciais da conexão e tente outra vez. Nenhum e-mail foi enviado.",
  providersTestCredsUnreadableTitle:
    "O Mailquilt não conseguiu ler as credenciais salvas",
  providersTestDescription:
    "Um e-mail via {name}, de {email}, para verificar se chega corretamente.",
  providersTestDetailServerSaid: "Resposta do servidor",
  providersTestDetailWentWrong: "O que deu errado",
  providersTestMessageIdTrigger: "ID da mensagem",
  providersTestNotFoundFix:
    "Alguém a excluiu. Recarregue a página para ver suas conexões.",
  providersTestNotFoundTitle: "Esta conexão não existe mais",
  providersTestRateLimitedFixMany: "Tente novamente em {minutes} minutos.",
  providersTestRateLimitedFixOne: "Tente novamente em 1 minuto.",
  providersTestRateLimitedTitle:
    "Você enviou {max} e-mails de teste nos últimos {minutes} minutos",
  providersTestReadOnlyFix:
    "Vá em Faturamento para escolher ou reativar um plano e tente enviar e-mails de teste novamente.",
  providersTestReadOnlyTitle: "Esta organização está em somente leitura",
  providersTestRoleFix:
    "Peça a um administrador ou proprietário para enviar e-mails de teste por este provedor.",
  providersTestRoleTitle:
    "Apenas um proprietário ou administrador pode enviar e-mails de teste",
  providersTestSendAction: "Enviar",
  providersTestSendAgainAction: "Enviar novamente",
  providersTestSendToLabel: "Enviar para",
  providersTestServerUnreachableFix: "Verifique sua conexão e tente novamente.",
  providersTestServerUnreachableTitle:
    "O Mailquilt não conseguiu acessar o servidor",
  providersTestSignedOutFix: "Entre novamente e tente outra vez.",
  providersTestSignedOutTitle: "Sua sessão foi encerrada",
  providersTestSuspendedFix:
    "Fale com o administrador da instância para remover a suspensão antes de enviar e-mails de teste.",
  providersTestSuspendedTitle: "O envio desta organização está suspenso",
  providersTestTitle: "Enviar um e-mail de teste",
  publicPagesDomainAddCloudflare: "Adicionar CNAME ao Cloudflare",
  publicPagesDomainAddCnameHelp:
    "Adicione este registro CNAME em {provider}. Até a verificação, os links dos destinatários continuam usando a URL padrão do Mailquilt.",
  publicPagesDomainChangeAction: "Alterar",
  publicPagesDomainChangeDomainAction: "Alterar domínio",
  publicPagesDomainCheckedInline: " Verificado {when}.",
  publicPagesDomainCheckedRecheckNote:
    "Verificado {when}. Verifica novamente a cada minuto enquanto esta página estiver aberta.",
  publicPagesDomainCheckedSuffix: ". Verificado {when}.",
  publicPagesDomainCheckingDns: "Verificando registros DNS…",
  publicPagesDomainCloudflareHintPrefix:
    "Usa Cloudflare? Defina o status do proxy como ",
  publicPagesDomainCloudflareHintStrong: "Somente DNS (nuvem cinza)",
  publicPagesDomainCloudflareHintSuffix:
    " para o Mailquilt verificar o CNAME e provisionar HTTPS.",
  publicPagesDomainCnameNameLabel: "Nome CNAME",
  publicPagesDomainCnamePointsTo: "O CNAME aponta para ",
  publicPagesDomainCnameTargetLabel: "Destino CNAME",
  publicPagesDomainDescription:
    "Sirva formulários de inscrição, centrais de preferências, descadastro, confirmação e páginas de arquivo web no seu próprio subdomínio.",
  publicPagesDomainDnsCheckFailedTitle: "Falha na verificação DNS",
  publicPagesDomainExpectedCnameTarget: "Destino CNAME esperado: ",
  publicPagesDomainFieldHelpDistinct:
    "Use um subdomínio dedicado diferente do seu domínio de rastreamento ({trackingDomain}).",
  publicPagesDomainFieldHelpNoTracking:
    "Use um subdomínio dedicado como pages.seudominio.com. Não reutilize o domínio raiz nem um host que já sirva um site.",
  publicPagesDomainFieldHelpPointPrefix: "Aponte o novo subdomínio para ",
  publicPagesDomainFieldHelpPointSuffix: " após salvar.",
  publicPagesDomainFieldLabel: "Domínio de páginas públicas",
  publicPagesDomainLoadFailed:
    "Não foi possível carregar o domínio de páginas públicas",
  publicPagesDomainLoading: "Carregando domínio de páginas públicas",
  publicPagesDomainMatchesTrackingError:
    "O domínio de páginas públicas deve ser diferente do seu domínio de rastreamento. Escolha outro subdomínio.",
  publicPagesDomainMemberEmpty:
    "Nenhum domínio de páginas públicas configurado",
  publicPagesDomainMemberPendingHelp:
    "As páginas públicas continuam usando a URL padrão do Mailquilt até que a verificação DNS seja concluída.",
  publicPagesDomainMemberReadOnly:
    "Apenas um proprietário ou administrador pode alterar o domínio de páginas públicas.",
  publicPagesDomainNotVerifiedDesc:
    "Registro CNAME ainda não correspondeu. Atualizações DNS podem levar alguns minutos.",
  publicPagesDomainNotVerifiedToast: "DNS ainda não verificado",
  publicPagesDomainPageTitle: "Domínio de páginas públicas",
  publicPagesDomainPreviewHeading: "URLs públicas hospedadas neste domínio",
  publicPagesDomainRemoveAction: "Remover domínio",
  publicPagesDomainRemoveDesc:
    "As páginas públicas em {domain} deixarão de responder imediatamente e novos e-mails usarão a URL padrão do Mailquilt.",
  publicPagesDomainRemoveDialogTitle: "Remover domínio de páginas públicas",
  publicPagesDomainRemoveErrorFallback:
    "O Mailquilt não conseguiu remover o domínio de páginas públicas. Verifique sua conexão e tente novamente.",
  publicPagesDomainRemoveFallbackDesc:
    "Remover este domínio personalizado de páginas públicas?",
  publicPagesDomainRemovedToast: "Domínio de páginas públicas removido",
  publicPagesDomainRemovedToastDesc:
    "As páginas públicas agora usam a URL padrão do Mailquilt.",
  publicPagesDomainRemoving: "Removendo…",
  publicPagesDomainResetWarningPrefix: "Trocar de ",
  publicPagesDomainResetWarningSuffix:
    " reinicia a verificação. Novos links voltam para a URL padrão do Mailquilt até que o novo subdomínio seja verificado.",
  publicPagesDomainResetWarningTitle:
    "Alterar este domínio reinicia a verificação",
  publicPagesDomainSaveAction: "Salvar domínio",
  publicPagesDomainSaveErrorFallback:
    "O Mailquilt não conseguiu salvar o domínio de páginas públicas. Verifique sua conexão e tente novamente.",
  publicPagesDomainSavedToast: "Domínio de páginas públicas salvo",
  publicPagesDomainSavedToastDesc:
    "{domain} salvo. Adicione o registro CNAME abaixo e verifique o DNS.",
  publicPagesDomainShowFullHostname: "Mostrar hostname completo",
  publicPagesDomainShowHostOnly: "Mostrar apenas rótulo do host",
  publicPagesDomainStatusNotConfigured: "Não configurado",
  publicPagesDomainStatusPending: "Verificação pendente",
  publicPagesDomainStatusVerified: "Verificado",
  publicPagesDomainStep1Title: "Escolher um subdomínio",
  publicPagesDomainStep2Title: "Adicionar o registro CNAME e verificar DNS",
  publicPagesDomainStep2WaitHelp:
    "Salve seu subdomínio no passo 1 para obter o registro CNAME para seu provedor DNS.",
  publicPagesDomainStepSrDone: "Passo {number}, concluído: ",
  publicPagesDomainStepSrLater: "Passo {number}: ",
  publicPagesDomainStepSrNext: "Passo {number}, próximo: ",
  publicPagesDomainStepSrWaiting: "Passo {number}, pendente: ",
  publicPagesDomainTargetUnavailable:
    "Indisponível no momento. Execute Verificar DNS ou fale com o administrador da instância.",
  publicPagesDomainUnavailableError:
    "Este domínio não está disponível. Pode estar reservado ou já em uso por outra organização.",
  publicPagesDomainVerifiedToast: "Domínio de páginas públicas verificado",
  publicPagesDomainVerifyAction: "Verificar DNS",
  publicPagesDomainVerifyErrorFallback:
    "O Mailquilt não conseguiu verificar o DNS agora. Verifique sua conexão e tente novamente.",
  publicPagesDomainVerifyRequiredError:
    "Salve primeiro um domínio de páginas públicas e depois verifique o DNS.",
  publicPagesDomainVerifyRoleError:
    "Apenas um proprietário ou administrador pode verificar o domínio de páginas públicas.",
  publicPagesDomainVerifying: "Verificando DNS…",
  publicPagesDomainWaitingCname:
    "Aguardando registro CNAME. Ainda não encontrado.",
  publicPagesDomainWrongTargetFoundPrefix: "CNAME encontrado apontando para ",
  publicPagesDomainWrongTargetTitle: "O CNAME aponta para o destino errado",
  publicPagesDomainWrongTargetUpdatePrefix: ". Atualize para ",
  publicPagesDomainYourDnsProvider: "seu provedor DNS",
  roleAdmin: "Administrador",
  roleMember: "Membro",
  roleOwner: "Proprietário",
  securityEnforced: "Obrigatória",
  securityLogClearFilter: "Limpar filtro",
  securityLogEmptyTitle: "Ainda não há eventos de segurança",
  securityLogFilterLabel: "Filtrar por tipo de evento",
  securityLogLoadFailed: "Não foi possível carregar o log de segurança",
  securityLogLoading: "Carregando log de segurança",
  securityLogNoMatchesTitle: "Nenhum evento de segurança correspondente",
  securityLogRestrictedDescription:
    "Apenas proprietários da organização podem ver o log de segurança de {days} dias.",
  securityLogRestrictedTitle: "Log de segurança restrito",
  securityLogTitle: "Log de segurança",
  securityNotEnrolled: "Não ativada",
  securityOptional: "Opcional",
  securityOrgPolicyLabel: "Política da organização",
  securityRequire2faLabel:
    "Exigir autenticação em dois fatores para todos os membros",
  securitySetUp2fa: "Configurar 2FA",
  securityTrackingPrivacyAbout:
    "Política padrão de medição de aberturas e cliques quando o contato não tem preferência explícita, mais webhooks de revogação do Consent Manager.",
  securityTrackingPrivacyAboutShort:
    "Política padrão de privacidade de rastreamento e webhooks de revogação do Consent Manager desta organização.",
  securityTrackingPrivacyLegend: "Perfil padrão de privacidade de rastreamento",
  securityTrackingPrivacyStandard: "Padrão",
  securityTrackingPrivacyStrict: "Estrito (desativado por padrão)",
  securityTrackingPrivacyTitle:
    "Privacidade de rastreamento e revogação de consentimento",
  securityTwoFactorAbout:
    "Exige 2FA por aplicativo autenticador para sessões no navegador e concessões MCP OAuth.",
  securityTwoFactorTitle: "Autenticação em dois fatores",
  securityYourTwoFactorLabel: "Sua 2FA da conta",
  trackingDomainAddCloudflare: "Adicionar CNAME ao Cloudflare",
  trackingDomainChangeAction: "Alterar domínio",
  trackingDomainClearAction: "Remover domínio",
  trackingDomainDnsName: "Nome",
  trackingDomainDnsOnly: "Somente DNS",
  trackingDomainDnsProxy: "Status do proxy",
  trackingDomainDnsTarget: "Destino",
  trackingDomainDnsType: "Tipo",
  trackingDomainFieldLabel: "Domínio de rastreamento",
  trackingDomainKeepCurrentAction: "Manter domínio atual",
  trackingDomainLoadFailed:
    "Não foi possível carregar o domínio de rastreamento",
  trackingDomainLoading: "Carregando domínio de rastreamento",
  trackingDomainNotConfiguredMember:
    "Nenhum domínio de rastreamento configurado",
  trackingDomainPageTitle: "Domínio de rastreamento",
  trackingDomainSaveAction: "Salvar domínio",
  trackingDomainSaveResetAction: "Salvar e reiniciar verificação",
  trackingDomainStep1SavedTitle: "Hostname de rastreamento salvo",
  trackingDomainStep1Title: "Escolher um domínio de rastreamento",
  trackingDomainStep2Title: "Apontar seu registro CNAME",
  transferAction: "Transferir propriedade",
  transferAwaitingAcceptance: "Aguardando aceitação",
  transferCancelAction: "Cancelar transferência",
  transferPendingTitle: "Transferência de propriedade pendente",
  transferReceivingOwnerLabel: "Novo proprietário",
  transferStatusLabel: "Status",
  transferTitle: "Transferir propriedade",
  twoFactorRequiredTitle: "Autenticação em dois fatores obrigatória",
  twoFactorSetUpAction: "Configurar autenticação em dois fatores",
} as const satisfies SettingsMessages;
