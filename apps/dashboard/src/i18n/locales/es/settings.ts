import type { SettingsMessages } from "../en/settings.ts";

export const esSettings = {
  addressChecksAbout:
    "La comprobación de sintaxis siempre está activa. Nunca consulta servidores SMTP de destinatarios en el puerto 25.",
  addressChecksLoadFailed:
    "No se pudo cargar la configuración de comprobación de direcciones",
  addressChecksLoading: "Cargando comprobaciones de direcciones",
  addressChecksTitle: "Comprobaciones integradas de direcciones",
  aiWritingAbout:
    "Ayuda de redacción opcional en los editores visuales usando la propia clave API de tu organización.",
  aiWritingTitle: "Asistente de redacción con IA",
  apiKeysAbout:
    "Tokens Bearer con permisos limitados (600 req/min) para sincronizar contactos, listas y campañas. No caducan hasta que se revocan.",
  apiKeysCopyKeyAction: "Copiar clave",
  apiKeysCreateAction: "Crear clave API",
  apiKeysDismissAction: "Cerrar",
  apiKeysEmptyActiveTitle: "No hay claves API activas",
  apiKeysEmptyDescription:
    "Crea un token Bearer con permisos específicos para integrar Mailquilt con tu backend.",
  apiKeysEmptyTitle: "Aún no hay claves API",
  apiKeysLoadFailed: "No se pudieron cargar las claves API",
  apiKeysLoading: "Cargando claves API",
  apiKeysRestrictedDescription:
    "Solo los propietarios y administradores de la organización pueden ver o gestionar claves API.",
  apiKeysRestrictedTitle: "Claves API restringidas",
  apiKeysRevokedSummary: "Claves revocadas ({count})",
  archiveAbout:
    "Publica campañas enviadas seleccionadas en un archivo web con feed RSS. Desactivado por defecto; el HTML archivado se aísla con Content-Security-Policy: sandbox.",
  archiveAboutShort:
    "Publica campañas enviadas seleccionadas en un archivo web con feed RSS. Desactivado por defecto.",
  archiveDescriptionLabel: "Descripción del archivo (opcional)",
  archiveEnableHelp:
    "Solo aparecen públicamente las campañas enviadas que publiques de forma explícita.",
  archiveEnableLabel: "Activar archivo web público y feed RSS",
  archiveEnabledAt: "Activo en /archive/{slug}",
  archiveReadOnlyNote:
    "Solo un propietario o administrador de la organización puede cambiar la configuración del archivo público.",
  archiveRssUrlLabel: "URL del feed RSS 2.0",
  archiveSlugLabel: "Slug del archivo",
  archiveTitle: "Archivo web público",
  archiveTitleLabel: "Título del archivo (opcional)",
  archiveTurnedOff: "El archivo web público está desactivado.",
  archiveUrlLabel: "URL del archivo público",
  billingAddOnsTitle: "Complementos",
  billingAllowanceReachedDesc:
    "Ya has enviado {sent} correos en este periodo de facturación, alcanzando la cuota mensual de {allowance}. El inicio y la programación de nuevas campañas se pausarán mientras los correos transaccionales y las automatizaciones activas continúan con el margen del 10 % hasta {buffer} correos hasta el próximo periodo.",
  billingBannerAddBurst: "Añadir ráfaga +1 M",
  billingBannerAddExtraOrgs: "Añadir organizaciones extra",
  billingBannerAddVolume: "Añadir bloque 10 M",
  billingBannerChoosePaidPlan: "Elegir un plan de pago",
  billingBannerDeletionPrefix: " y los datos se eliminarán el ",
  billingBannerDismissUsage: "Descartar aviso de uso",
  billingBannerExtend7Days: "Ampliar 7 días",
  billingBannerExtendErrorFallback:
    "Mailquilt no pudo ampliar tu prueba. Comprueba tu conexión e inténtalo de nuevo.",
  billingBannerExtendErrorTitle: "No se pudo ampliar la prueba",
  billingBannerExtendedToastDesc: "Tu prueba ahora termina el {date}.",
  billingBannerExtendedToastTitle: "Prueba ampliada 7 días",
  billingBannerExtending: "Ampliando…",
  billingBannerFeedbackLink: "cuéntanos por qué no actualizaste",
  billingBannerOrgReadOnlyDesc:
    "Esta organización supera el límite del plan de la cuenta de facturación. Los envíos y cambios permanecen pausados hasta que el propietario actualice el plan o elimine las organizaciones excedentes.",
  billingBannerOrgReadOnlyTitle: "Esta organización está en solo lectura",
  billingBannerOverOrgLimitDesc:
    "Los envíos y cambios permanecen pausados para las organizaciones que superan tu límite de {limit} organizaciones hasta que añadas más en Facturación o elimines las excedentes.",
  billingBannerOverOrgLimitTitleMany:
    "{count} organizaciones superan el límite de tu plan y están en solo lectura",
  billingBannerOverOrgLimitTitleOne:
    "1 organización supera el límite de tu plan y está en solo lectura",
  billingBannerReviewBilling: "Revisar facturación",
  billingBannerTrialEndedEligibleMiddle:
    ". Aún no has enviado ningún correo, así que puedes ampliarla una vez por 7 días, ",
  billingBannerTrialEndedExportLink: "exportar contactos",
  billingBannerTrialEndedMemberAsk:
    "Pide al propietario de la cuenta de facturación que elija un plan.",
  billingBannerTrialEndedMemberTitle:
    "La prueba gratuita de 14 días de tu organización ha terminado",
  billingBannerTrialEndedOr: " o ",
  billingBannerTrialEndedOwnerResumePrefix:
    "Elige un plan para conservar tus datos y reanudar los envíos, o ",
  billingBannerTrialEndedOwnerTitle:
    "Tu prueba gratuita de 14 días ha terminado",
  billingBannerTrialEndedSendingPaused: "Los envíos están pausados",
  billingBannerTrialEndedSharedTitle:
    "La prueba gratuita de 14 días de esta cuenta de facturación ha terminado ({count} organizaciones)",
  billingBannerTrialEndingEligibleDesc:
    "Aún no has enviado ningún correo, así que puedes ampliar una vez por 7 días o elegir un plan para seguir enviando.",
  billingBannerTrialEndingMemberDesc:
    "Pide al propietario de la cuenta de facturación que elija un plan para seguir enviando.",
  billingBannerTrialEndingOwnerDesc:
    "Elige un plan para seguir enviando después de tu prueba.",
  billingBannerTrialEndsManyDays: "Tu prueba termina en {days} días",
  billingBannerTrialEndsOneDay: "Tu prueba termina en 1 día",
  billingBannerTrialEndsToday: "Tu prueba termina hoy",
  billingBannerUpdatePayment: "Actualizar pago",
  billingBannerUpgradePro: "Pasar a Pro",
  billingBetaPlanName: "Beta (cortesía)",
  billingBurstDesc:
    "Cada paquete añade 1.000.000 correos/mes por 25 $/mes (250 $/año), prorrateado a través de Creem.",
  billingBurstErrorFallback:
    "Mailquilt no pudo actualizar los paquetes de ráfaga. Comprueba tu conexión e inténtalo de nuevo.",
  billingBurstLabel: "Paquetes extra de 1 M",
  billingBurstSaveAction: "Guardar paquetes",
  billingBurstStepperDescUnverified:
    "Añade 1.000.000 correos/mes por paquete (hasta 10.000.000/mes de autoservicio sin verificación).",
  billingBurstStepperDescVerified:
    "Número de paquetes adicionales de 1 M/mes por encima de tu cuota de {base}.",
  billingBurstTitle: "Volumen extra de envío (paquetes +1 M)",
  billingBurstUpdatedToastTitle: "Capacidad de ráfaga actualizada",
  billingCancelSubscriptionAction: "Cancelar suscripción",
  billingChangePlanAction: "Cambiar plan",
  billingChoosePlanTitle: "Elegir un plan",
  billingColOrganization: "Organización",
  billingColPerOrgShare: "Uso por org.",
  billingColPoolShare: "Uso del pool",
  billingColSentThisPeriod: "Enviados este periodo",
  billingContinueCheckoutAction: "Continuar al pago",
  billingDialogAddOnNote:
    "Puedes añadir organizaciones extra, paquetes +1 M o bloques +10 M después del pago en Complementos.",
  billingDialogChangeDesc:
    "Los cambios se aplican de inmediato y se prorratean a través de Creem.",
  billingDialogCheckoutDesc:
    "Elige un plan alojado y una periodicidad de cobro. Completarás el pago en Creem.",
  billingDialogCheckoutErrorFallback:
    "Mailquilt no pudo iniciar el pago. Comprueba tu conexión e inténtalo de nuevo.",
  billingDialogCheckoutTotalLabel: "Total del pago",
  billingDialogDoneAction: "Listo",
  billingDialogInvalidCheckoutLink:
    "Mailquilt recibió un enlace de pago no válido del proveedor de facturación.",
  billingDialogNewTotalLabel: "Nuevo total",
  billingDialogOrgLimitError:
    "Esta cuenta de facturación tiene {count} organizaciones, lo que supera el límite de {limit} organizaciones de {plan}.",
  billingDialogUpdatePlanAction: "Actualizar plan",
  billingDialogUpdatePlanErrorFallback:
    "Mailquilt no pudo actualizar tu plan. Comprueba tu conexión e inténtalo de nuevo.",
  billingDialogUpdatedPlanToast: "Plan actualizado",
  billingEmailsPerMonth: "{count} correos/mes",
  billingEmptyDescription:
    "Esta organización no está vinculada a una cuenta de facturación alojada.",
  billingEmptyTitle: "Sin cuenta de facturación",
  billingExportContactsAction: "Exportar contactos",
  billingExportDataTitle: "Exportar tus datos",
  billingExtraOrgsDescMany:
    "{plan} incluye {base} organizaciones aisladas. Añade o quita organizaciones extra por 15 $/mes (150 $/año) cada una, prorrateado con Creem.",
  billingExtraOrgsDescOne:
    "{plan} incluye {base} organización aislada. Añade o quita organizaciones extra por 15 $/mes (150 $/año) cada una, prorrateado con Creem.",
  billingExtraOrgsErrorFallback:
    "Mailquilt no pudo actualizar las organizaciones extra. Comprueba tu conexión e inténtalo de nuevo.",
  billingExtraOrgsSaveAction: "Guardar organizaciones",
  billingExtraOrgsStepperDescMinMany:
    "Actualmente tienes {count} organizaciones, así que se requieren al menos {min} organizaciones extra.",
  billingExtraOrgsStepperDescMinOne:
    "Actualmente tienes {count} organizaciones, así que se requiere al menos {min} organización extra.",
  billingExtraOrgsStepperDescUsage:
    "Usando actualmente {count} de {limit} organizaciones incluidas.",
  billingExtraOrgsTitle: "Organizaciones extra",
  billingExtraOrgsTotalLabel: "Total de organizaciones",
  billingExtraOrgsTotalValue: "{total} ({base} base + {extra} extra)",
  billingExtraOrgsUpdatedToastDesc: "{total} organizaciones incluidas en total",
  billingExtraOrgsUpdatedToastTitle: "Organizaciones extra actualizadas",
  billingExtraOrgsWarnBelowMinMany:
    "Actualmente tienes {count} organizaciones, lo que supera el límite de {limit} organizaciones. Mantén al menos {min} organizaciones extra.",
  billingExtraOrgsWarnBelowMinOne:
    "Actualmente tienes {count} organizaciones, lo que supera el límite de {limit} organizaciones. Mantén al menos {min} organización extra.",
  billingHeaderDescOwner:
    "Plan, pool de envío compartido y estado de organizaciones de tu cuenta de facturación {plan}.",
  billingHeaderDescSingle:
    "Plan, cuota mensual de envío y facturas de la cuenta de facturación vinculada a esta organización.",
  billingHealthLoadFailed: "No se pudo cargar el estado de las organizaciones",
  billingHealthLoading: "Cargando estado de las organizaciones",
  billingHealthRegionLabel: "Estado de las organizaciones",
  billingIntervalAnnual: "Anual (2 meses gratis)",
  billingIntervalLegend: "Periodo de facturación",
  billingIntervalMonthly: "Mensual",
  billingLoadFailed: "No se pudieron cargar los datos de facturación",
  billingLoading: "Cargando facturación",
  billingMonthlyAllowanceLabel: "Cuota mensual",
  billingMonthlySendsAbout:
    "Envíos aceptados de campañas, automatizaciones, correos transaccionales y confirmaciones. Los envíos de prueba no cuentan.",
  billingMonthlySendsTitle: "Envíos mensuales",
  billingNeedsOrgDesc:
    "La facturación pertenece a la cuenta de facturación de tu organización. Nombra primero una organización en Inicio.",
  billingNoCardOnFile: "Sin tarjeta registrada",
  billingOpenPortalAction: "Abrir portal de facturación",
  billingOpeningPortal: "Abriendo portal…",
  billingPaymentInvoicesAbout:
    "Creem, nuestro comerciante registrado, gestiona los métodos de pago, datos fiscales y recibos en PDF.",
  billingPaymentInvoicesTitle: "Pagos y facturas",
  billingPlanAboutBeta:
    "Esta cuenta de facturación tiene acceso beta de cortesía gestionado por el equipo de Mailquilt.",
  billingPlanAboutShared:
    "Tu plan alojado y ciclo de facturación para todas las organizaciones de esta cuenta.",
  billingPlanAboutSingle:
    "Tu plan alojado y ciclo de facturación para esta organización.",
  billingPlanAboutTrial:
    "Tu prueba alojada de 14 días sin tarjeta. Incluye todas las funciones principales mientras evalúas Mailquilt.",
  billingPlanTitle: "Plan",
  billingQuotaClearedToast:
    "Cuotas mensuales de envío eliminadas para {organization}.",
  billingQuotaDescription:
    "Los límites estrictos detienen los envíos de una organización sin afectar a las demás.",
  billingQuotaHardDesc:
    "Detiene los envíos de campañas y transaccionales de esta organización al alcanzarlo. Déjalo vacío para usar el pool compartido.",
  billingQuotaHardLabel: "Límite mensual estricto",
  billingQuotaHardPlaceholder: "p. ej. 50000",
  billingQuotaPoolLabel: "pool {plan}",
  billingQuotaSaveAction: "Guardar cuota",
  billingQuotaSaveErrorFallback:
    "No se pudo guardar la cuota mensual de envío. Inténtalo de nuevo.",
  billingQuotaSaving: "Guardando cuota…",
  billingQuotaSentSummary:
    "{sent} enviados este mes ({remaining} de {allowance} restantes en el {pool})",
  billingQuotaSoftDesc:
    "Envía un correo al propietario de la cuenta de facturación por periodo. No bloquea los envíos.",
  billingQuotaSoftLabel: "Umbral de alerta mensual",
  billingQuotaSoftPlaceholder: "p. ej. 40000",
  billingQuotaTitle: "Cuota mensual de envío",
  billingQuotaUpdatedToast:
    "Cuota mensual de envío actualizada para {organization}.",
  billingReactivateAction: "Reactivar plan",
  billingReactivateTitle: "Reactivar",
  billingRegionLabel: "Facturación",
  billingRowGracePeriod: "Periodo de gracia",
  billingRowOrganizations: "Organizaciones",
  billingRowPayment: "Pago",
  billingRowPlan: "Plan",
  billingRowSendAllowance: "Cuota de envío",
  billingRowTotal: "Total",
  billingRowTrialEnds: "Fin de prueba",
  billingSendCapUpdatedDesc:
    "El límite mensual de envío ahora es de {count} correos/mes",
  billingSoftBufferReachedDesc:
    "Ya has enviado {sent} correos en este periodo, alcanzando o superando el margen flexible de {buffer} ({allowance} de cuota + 10 % de margen). Las campañas nuevas o programadas, correos transaccionales, automatizaciones activas y confirmaciones de doble opt-in quedarán bloqueados hasta el próximo periodo.",
  billingStartingCheckout: "Iniciando pago…",
  billingStatusPastDue: "Vencido",
  billingStatusReadOnly: "Solo lectura",
  billingStepperDecreaseAria: "Disminuir {label}",
  billingStepperIncreaseAria: "Aumentar {label}",
  billingSwitchAnnualAction: "Cambiar a anual (2 meses gratis)",
  billingTabPlanAndBilling: "Plan y facturación",
  billingTrialPlanName: "Prueba gratuita de 14 días",
  billingTwoFactorDefaultDetail:
    "Esta cuenta de facturación incluye una organización que exige autenticación en dos pasos. Configura 2FA en tu cuenta para continuar.",
  billingTwoFactorRequiredBy: "Exigido por {organization}. {detail}",
  billingUpdatedTotalLabel: "Total actualizado",
  billingUsageByOrgTitle: "Uso por organización",
  billingViewCampaignReportsAction: "Ver informes de campañas",
  billingViewPastInvoicesAction: "Ver facturas anteriores",
  billingViewSuppressionsAction: "Ver supresiones",
  billingVolumeDesc:
    "Cada bloque extra añade 10.000.000 correos/mes por 150 $/mes (1.500 $/año), prorrateado con Creem.",
  billingVolumeErrorFallback:
    "Mailquilt no pudo actualizar los bloques de volumen. Comprueba tu conexión e inténtalo de nuevo.",
  billingVolumeLabel: "Bloques extra de 10 M",
  billingVolumeSaveAction: "Guardar volumen",
  billingVolumeStepperDescUnverified:
    "Se requiere verificación de alto volumen para mantener o añadir bloques de +10 M. Pon 0 para quitar los bloques existentes.",
  billingVolumeStepperDescVerified:
    "Número de bloques adicionales de 10 M/mes por encima de tu cuota de {base}.",
  billingVolumeTitle: "Volumen extra de envío (bloques +10 M)",
  billingVolumeUpdatedToastTitle: "Capacidad de volumen actualizada",
  billingWhenTrialEndsTitle: "Al finalizar la prueba",
  brandKitAccentColorLabel: "Color de acento",
  brandKitAddLink: "Añadir enlace",
  brandKitBackgroundColorLabel: "Color de fondo",
  brandKitFontStackLabel: "Tipografía del correo",
  brandKitFooterLineLabel: "Línea de pie de marca (opcional)",
  brandKitGuardrailsAbout:
    "Comprueba los correos visuales frente a tus colores y fuentes guardados antes de enviar, con correcciones reversibles en un clic.",
  brandKitGuardrailsTitle: "Controles de marca",
  brandKitIdentityAbout:
    "Se aplica por defecto en correos Markdown y plantillas visuales. Colores en hex de 6 dígitos y enlaces con https://.",
  brandKitIdentityTitle: "Identidad de marca",
  brandKitLogoUrlLabel: "URL del logotipo (opcional)",
  brandKitPreviewTitle: "Vista previa en vivo",
  brandKitPrimaryColorLabel: "Color principal",
  brandKitRemoveLink: "Quitar enlace",
  brandKitResetDefaults: "Restablecer",
  brandKitSocialLinksLabel: "Enlaces sociales ({count}/{max})",
  brandKitTextColorLabel: "Color del texto",
  cloneAutomationAction: "Clonar automatización",
  cloneAutomationBusy: "Clonando automatización…",
  cloneAutomationDesc:
    "Crea una copia en borrador de esta automatización en otra organización que gestiones.",
  cloneAutomationHelper:
    "Se clona como borrador sin ejecuciones activas. Las listas, etiquetas y campos coincidentes se reasignan automáticamente; las imágenes se copian a la organización de destino.",
  cloneChipAdminRequired: "Requiere admin",
  cloneChipDifferentAccount: "Otra cuenta",
  cloneChipNotEligible: "No elegible",
  cloneCopiedHeading: "Copiado al destino ({count})",
  cloneDestinationCount: "{count} organizaciones",
  cloneDestinationFilteredCount: "{filtered} de {total}",
  cloneDestinationLabel: "Organización de destino",
  cloneDestinationListAria: "Organizaciones de destino",
  cloneDoneAutomationAttention:
    "“{name}” se guardó como borrador sin ejecuciones activas. Revisa los elementos siguientes antes de activarla.",
  cloneDoneAutomationClean:
    "“{name}” se guardó como borrador sin ejecuciones activas. Ninguna referencia requiere atención.",
  cloneDoneSegmentAttention:
    "“{name}” se copió a {organization}. Revisa las reglas siguientes antes de usarlo en una campaña.",
  cloneDoneSegmentClean:
    "“{name}” se copió y está listo para usarse. Ninguna referencia requiere atención.",
  cloneDoneTemplateAttention:
    "“{name}” se guardó como plantilla en borrador. Revisa los elementos siguientes antes de publicarla.",
  cloneDoneTemplateClean:
    "“{name}” se guardó como plantilla en borrador y está lista para editar. Ninguna referencia requiere atención.",
  cloneEmptyDescription:
    "Necesitas un rol de Administrador o Propietario en al menos otra organización para clonar aquí. Crea otra organización o pide a un propietario que actualice tu rol.",
  cloneEmptyTitle: "No hay organizaciones de destino elegibles",
  cloneErrorFallback:
    "Mailquilt no pudo clonar este elemento ahora mismo. Comprueba tu conexión e inténtalo de nuevo.",
  cloneErrorNotFound: "{target} ya no está accesible. Elige otra organización.",
  cloneErrorReadOnly:
    "{target} está en solo lectura por su estado de facturación. Actualiza la facturación antes de clonar aquí.",
  cloneErrorRole:
    "Tu rol en {target} cambió. Se requiere acceso de administrador o propietario para clonar aquí.",
  cloneErrorStorage:
    "El almacenamiento de imágenes no está disponible temporalmente. Intenta clonar de nuevo en breve.",
  cloneErrorSuspended:
    "{target} está suspendida y no puede recibir elementos clonados.",
  cloneErrorTwoFactor:
    "{target} requiere autenticación en dos pasos. Configura 2FA en tu cuenta antes de clonar aquí.",
  cloneFilterAria: "Filtrar organizaciones",
  cloneFilterPlaceholder: "Filtrar organizaciones…",
  cloneMatchedAutoHeading: "Asociado automáticamente ({count})",
  cloneNeedsAttentionHeading: "Requiere atención ({count})",
  cloneNoFilterMatches: "Ninguna organización coincide con tu filtro.",
  cloneOpenInOrgAction: "Abrir en {organization}",
  cloneSegmentAction: "Clonar segmento",
  cloneSegmentBusy: "Clonando segmento…",
  cloneSegmentDesc:
    "Crea una copia de este segmento en otra organización que gestiones.",
  cloneSegmentHelper:
    "Las listas, etiquetas y campos personalizados coincidentes se reasignan automáticamente. Las reglas sin coincidencia se limpian para revisión.",
  cloneStatusCopied: "Copiado",
  cloneStatusPreserved: "Conservado",
  cloneStatusRemapped: "Reasignado",
  cloneStayHereAction: "Quedarse aquí",
  cloneTemplateAction: "Clonar plantilla",
  cloneTemplateBusy: "Clonando plantilla…",
  cloneTemplateDesc:
    "Crea una copia en borrador de esta plantilla en otra organización que gestiones.",
  cloneTemplateHelper:
    "Se clona como borrador sin publicar. Las regiones de marca bloqueadas se conservan y las imágenes internas se copian al destino.",
  cloneTitleDone: "Clonado a {organization}",
  cloneTitleFallback: "Clonar a otra organización",
  cloneTitleItem: "Clonar “{name}”",
  cloneUnsavedNotice:
    "Clona la última versión guardada. Guarda primero para incluir los cambios sin guardar.",
  cloudflareAddCnameVerifyAction: "Añadir CNAME y verificar",
  cloudflareBadgeAlreadySet: "Ya configurado",
  cloudflareBadgeCreate: "Crear (solo DNS)",
  cloudflareBadgeSkip: "Omitir",
  cloudflareCheckDnsNowAction: "Comprobar DNS ahora",
  cloudflareClearPreviewAction: "Limpiar vista previa",
  cloudflareCnameAddedToastDesc:
    "CNAME añadido en {zone}. Mailquilt volverá a comprobar el DNS automáticamente.",
  cloudflareCnameAddedToastTitle: "CNAME añadido a Cloudflare",
  cloudflareCnameDialogDesc:
    "Añade el registro CNAME para {domain} con un token de un solo uso. Mailquilt nunca guarda este token, configura el registro como solo DNS y nunca sobrescribe un registro en conflicto.",
  cloudflareCreateTokenLink: "Crear token de un solo uso en Cloudflare",
  cloudflareDnsAddRecordMany: "Añadir {count} registros",
  cloudflareDnsAddRecordOne: "Añadir 1 registro",
  cloudflareDnsDialogDescNonSes:
    "Añade el registro DMARC de Mailquilt para {domain} en Cloudflare con un token de un solo uso. Mailquilt nunca guarda este token, configura cada registro como solo DNS y nunca sobrescribe registros existentes; copia las claves DKIM de tu proveedor por separado.",
  cloudflareDnsDialogDescSes:
    "Añade los registros DNS faltantes para {domain} en Cloudflare con un token de un solo uso. Mailquilt nunca guarda este token, configura cada registro como solo DNS y nunca sobrescribe registros DMARC, SPF o MX existentes.",
  cloudflareDnsDialogTitle: "Añadir registros a Cloudflare",
  cloudflareDnsDmarcLegend: "Política DMARC (al crear un nuevo registro)",
  cloudflareDnsDmarcNoneDesc:
    "v=DMARC1; p=none. Inicio seguro que no enviará a cuarentena el correo corporativo existente.",
  cloudflareDnsDmarcNoneLabel: "Solo supervisar (inicio seguro recomendado)",
  cloudflareDnsDmarcQuarantineDesc:
    "v=DMARC1; p=quarantine. Indica a los buzones que envíen a spam los correos que fallen.",
  cloudflareDnsDmarcQuarantineLabel: "Enviar a cuarentena los correos fallidos",
  cloudflareDnsDomainNotFound: "Este dominio ya no existe.",
  cloudflareDnsNoChangesToastDesc:
    "No hicieron falta registros nuevos en {zone}.",
  cloudflareDnsNoChangesToastTitle: "No hacen falta cambios DNS",
  cloudflareDnsPlannedChangesZone: "Cambios previstos para la zona {zone}",
  cloudflareDnsPriority: "Prioridad {priority}",
  cloudflareDnsRecheckAction: "Volver a comprobar DNS",
  cloudflareDnsUpdatedToastDescMany:
    "Se añadieron {count} registros DNS en {zone} y se volvió a comprobar {domain}.",
  cloudflareDnsUpdatedToastDescOne:
    "Se añadió 1 registro DNS en {zone} y se volvió a comprobar {domain}.",
  cloudflareDnsUpdatedToastTitle: "DNS de Cloudflare actualizado",
  cloudflareErrorFallback:
    "Mailquilt no pudo conectar con Cloudflare DNS. Comprueba el token e inténtalo de nuevo.",
  cloudflareErrorInsufficientRole:
    "Solo un propietario o administrador de la organización puede actualizar Cloudflare DNS.",
  cloudflareErrorPublicPagesRequired:
    "Guarda primero un dominio de páginas públicas e inténtalo de nuevo.",
  cloudflareErrorTrackingRequired:
    "Guarda primero un dominio de seguimiento e inténtalo de nuevo.",
  cloudflareNoChangesToastDesc: "No se añadieron registros nuevos en {zone}.",
  cloudflareNoChangesToastTitle: "No se realizaron cambios DNS",
  cloudflareOpensNewTabSr: " (se abre en una pestaña nueva)",
  cloudflarePlannedChangeZone: "Cambio previsto para la zona {zone}",
  cloudflarePreviewChangesAction: "Previsualizar cambios",
  cloudflareRequestFailedTitle: "Error en la solicitud a Cloudflare DNS",
  cloudflareTargetPrefix: "Destino: ",
  cloudflareTokenHelp:
    "Preselecciona Zone Read y DNS Edit. Puedes revocarlo en Cloudflare justo después de este paso.",
  cloudflareTokenLabel: "Token API de Cloudflare de un solo uso",
  cloudflareTokenPlaceholder: "Pegar token",
  cloudflareTokenRequiredError:
    "Pega un token API de Cloudflare de un solo uso.",
  cloudflareTokenShowLabel: "Mostrar token",
  cloudflareTrackingVerifiedToast: "Dominio de seguimiento verificado",
  consentAdminManaged: "Gestionado por admin",
  consentCopiedSecretToast: "Secreto de firma copiado",
  consentCopiedUrlToast: "URL del endpoint de retirada copiada",
  consentCopySecretAction: "Copiar secreto",
  consentCopySecretFailed:
    "No se pudo copiar el secreto de firma. Selecciónalo manualmente.",
  consentCopyUrlFailed: "No se pudo copiar la URL. Selecciónala manualmente.",
  consentCopyUrlLabel: "Copiar URL",
  consentEndpointHelp:
    "Acepta solicitudes firmadas con HMAC-SHA256 (x-mailquilt-signature y x-mailquilt-timestamp) o una clave API con permiso contacts:write.",
  consentEndpointLabel: "Endpoint de retirada de Consent Manager",
  consentLoadFailedTitle: "No se pudo cargar el estado del secreto de firma",
  consentLoadingStatusAria: "Cargando estado del webhook de Consent Manager",
  consentLoadingStatusText: "Cargando estado del secreto de firma…",
  consentNewSecretNote:
    "Copia este secreto de firma ahora. Mailquilt no volverá a mostrarlo.",
  consentNewSecretTitle: "Nuevo secreto de firma de Consent Manager",
  consentReadOnlyNote:
    "Solo los propietarios y administradores pueden ver o rotar el secreto de firma de Consent Manager.",
  consentRotateAction: "Rotar secreto",
  consentRotateDialogDesc:
    "Rotar genera un nuevo secreto de firma de inmediato. Cualquier Consent Manager con el secreto anterior recibirá 401 hasta actualizarse.",
  consentRotateDialogTitle: "¿Rotar secreto de firma de Consent Manager?",
  consentRotateErrorFallback:
    "Mailquilt no pudo rotar el secreto de firma. Comprueba tu conexión e inténtalo de nuevo.",
  consentRotateErrorRole:
    "Solo un propietario o administrador puede rotar el secreto de firma de Consent Manager.",
  consentRotatedToast: "Secreto de firma de Consent Manager rotado",
  consentRotating: "Rotando…",
  consentSecretSetSr: "Secreto de firma de Consent Manager definido ({prefix})",
  consentSigningSecretHelp:
    "Los secretos se cifran en reposo y se muestran una sola vez al rotarlos.",
  consentSigningSecretLabel: "Secreto de firma",
  consentWebhookLabel: "Webhook de Consent Manager",
  domainsAddAction: "Añadir dominio",
  domainsAddPageDescription:
    "Mailquilt muestra los registros DNS necesarios y los comprueba en cuanto lo añades.",
  domainsAddPageTitle: "Añadir dominio",
  domainsAddSectionDkimTitle: "Selectores DKIM",
  domainsAddSectionDomainTitle: "Dominio",
  domainsAdminRequiredTitle: "Se requiere acceso de administrador",
  domainsCheckNow: "Comprobar ahora",
  domainsChecking: "Comprobando…",
  domainsColActions: "Acciones",
  domainsColDomain: "Dominio",
  domainsColLastChecked: "Última comprobación",
  domainsColStatus: "Estado",
  domainsEditAddSelectorAction: "Añadir otro selector",
  domainsEditDescription:
    "Actualiza los selectores DKIM o la ruta de retorno de {domain}. Al guardar se limpia la comprobación anterior y se vuelve a comprobar el DNS.",
  domainsEditDuplicateSelectorError: "Introduce cada selector una sola vez.",
  domainsEditErrorFallback:
    "Mailquilt no pudo actualizar {domain}. Comprueba tu conexión e inténtalo de nuevo.",
  domainsEditErrorRole:
    "Solo un propietario o administrador de la organización puede editar un dominio.",
  domainsEditMaxSelectorsNote: "Un dominio puede tener hasta {max} selectores.",
  domainsEditRemoveSelectorAria: "Quitar selector {index}",
  domainsEditReturnPathHelp: "Déjalo vacío para quitar la ruta de retorno.",
  domainsEditReturnPathLabel: "Dominio de ruta de retorno (opcional)",
  domainsEditSelectorHelp: "Solo la parte anterior a ._domainkey. {examples}",
  domainsEditSelectorLabel: "Selector {index}",
  domainsEditTitle: "Editar {domain}",
  domainsEditTooLongError:
    "Este dominio y sus selectores son demasiado largos para consultarlos por DNS.",
  domainsEditUpdatedRecheckedDesc:
    "Se volvieron a comprobar los registros DNS.",
  domainsEditUpdatedRetryDesc:
    "Cambios guardados. Abre el dominio para reintentar la comprobación DNS.",
  domainsEditUpdatedToastTitle: "{domain} actualizado",
  domainsEmptyDescriptionAdmin:
    "Añade el dominio desde el que envías tus campañas, como news@tumarca.com. Mailquilt muestra los registros DNS y los verifica.",
  domainsEmptyDescriptionMember:
    "Pide a un administrador o propietario de la organización que añada el dominio de envío.",
  domainsEmptyTitle: "Aún no hay dominios",
  domainsGoToDomains: "Ir a Dominios",
  domainsLoadFailed: "No se pudieron cargar los dominios",
  domainsLoading: "Cargando dominios",
  domainsMenuEditAction: "Editar dominio",
  domainsMenuMoreAria: "Más opciones para {domain}",
  domainsNeverChecked: "Nunca",
  domainsNotFoundError:
    "{domain} ya no existe. Puede que alguien lo haya eliminado.",
  domainsPageDescription:
    "Las campañas solo se envían desde dominios aquí cuyos registros DKIM y DMARC sean válidos. Mailquilt vuelve a comprobarlos antes de cada envío.",
  domainsPageTitle: "Dominios",
  domainsReadGuide: "Leer la guía",
  domainsRemoveAction: "Quitar dominio",
  domainsRemoveDescription:
    "Las campañas desde direcciones en {domain} no podrán enviarse ni iniciarse según lo programado hasta volver a añadirlo. Sus registros DNS permanecen igual.",
  domainsRemoveErrorFallback:
    "Mailquilt no pudo confirmar la eliminación de {domain}. Inténtalo de nuevo.",
  domainsRemoveErrorRole:
    "Solo un propietario o administrador de la organización puede quitar un dominio.",
  domainsRemoveTitle: "¿Quitar {domain}?",
  domainsRemovedToast: "{domain} eliminado",
  domainsStatusBlocked: "Aún no puede enviar",
  domainsStatusChecking: "Comprobando registros DNS…",
  domainsStatusReady: "Listo",
  domainsStatusUnchecked: "Sin comprobar",
  domainsStatusWarningMany: "Listo, con {count} avisos",
  domainsStatusWarningOne: "Listo, con 1 aviso",
  incomingWebhooksAbout:
    "Recibe webhooks JSON firmados para añadir contactos, suscribirlos a listas, aplicar etiquetas o registrar eventos.",
  incomingWebhooksAddAction: "Añadir webhook entrante",
  incomingWebhooksEmptyDescription:
    "Conecta Typeform, Tally, Cal.com, Calendly o cualquier app que envíe JSON firmado para añadir contactos y registrar eventos.",
  incomingWebhooksEmptyTitle: "Aún no hay webhooks entrantes",
  incomingWebhooksLoadFailed: "No se pudieron cargar los webhooks entrantes",
  incomingWebhooksLoading: "Cargando webhooks entrantes",
  incomingWebhooksRestrictedDescription:
    "Solo los propietarios y administradores de la organización pueden ver o gestionar webhooks entrantes.",
  incomingWebhooksRestrictedTitle: "Webhooks entrantes restringidos",
  instanceAccountEmailsTitle: "Correos de cuenta",
  instanceAdminReadyTitle: "Tu cuenta de administrador está lista",
  instanceBillingAccountsAbout:
    "Cuentas de facturación alojadas en esta instancia. Concede acceso beta, fija límites beta o aprueba volúmenes superiores a 10 M/mes.",
  instanceBillingAccountsTitle: "Cuentas de facturación",
  instanceContinueToHome: "Ir a Inicio",
  instanceGoToHome: "Ir a Inicio",
  instanceLoadFailed: "No se pudo cargar la configuración de instancia",
  instanceLoading: "Cargando configuración de instancia",
  instanceNotAdminDescription:
    "Solo quien administra esta instancia de Mailquilt puede ver o cambiar su configuración.",
  instanceOrgsClearFilters: "Limpiar filtros",
  instanceOrgsFilterStatusLabel: "Filtrar organizaciones por estado",
  instanceOrgsNoMatchesDescription:
    "Ninguna organización coincide con tu búsqueda o filtro de estado.",
  instanceOrgsNoMatchesTitle: "Sin organizaciones coincidentes",
  instanceOrgsSearchLabel: "Buscar organizaciones",
  instanceOrgsSearchPlaceholder: "Nombre, ID org_ o dominio de seguimiento",
  instanceOrgsSuspendAction: "Suspender",
  instanceOrgsSuspendedChip: "Suspendida",
  instanceOrgsTitle: "Organizaciones",
  instanceOrgsUnsuspendAction: "Reactivar",
  instanceOrgsUnsuspending: "Reactivando…",
  instancePageDescription:
    "Se aplican a todos en esta instancia de Mailquilt. Solo tú puedes verlos como administrador.",
  instancePageTitle: "Configuración de instancia",
  instanceReadinessAbout:
    "Comprobaciones operativas de esta instancia autoalojada.",
  instanceReadinessEnabled: "Activo",
  instanceReadinessNotSet: "Sin definir",
  instanceReadinessOptional: "Opcional",
  instanceReadinessReady: "Listo",
  instanceReadinessReminder: "Recordatorio",
  instanceReadinessSyncNeeded: "Requiere sincronización",
  instanceReadinessTemplateUploads: "Subida de imágenes en plantillas",
  instanceReadinessTitle: "Estado de la instancia",
  instanceSaveProvider: "Guardar proveedor",
  instanceSendTestEmail: "Enviar correo de prueba",
  instanceSignUpAbout:
    "Cualquiera con cuenta puede iniciar sesión. Aquí decides quién puede crear una.",
  instanceSignUpInviteOnly: "Solo con invitación",
  instanceSignUpInviteOnlyDesc:
    "Solo las personas invitadas por un propietario de organización pueden crear una cuenta.",
  instanceSignUpOpen: "Cualquiera con la dirección",
  instanceSignUpOpenDesc:
    "Cualquiera que pueda abrir {host} puede crear una cuenta y sus propias organizaciones.",
  instanceSignUpTitle: "Quién puede registrarse",
  instanceTelemetryAbout:
    "Contadores anónimos en el servidor, uso de funciones y tipos de proveedores ayudan a priorizar qué construye Mailquilt.",
  instanceTelemetrySwitchLabel: "Enviar telemetría anónima de uso",
  instanceTelemetryTitle: "Telemetría de uso",
  mcpAgentsTitle: "MCP y agentes",
  mcpApprovalsTitle: "Aprobaciones humanas pendientes",
  mcpClientsTitle: "Clientes MCP conectados",
  mcpEndpointLabel: "Endpoint MCP remoto",
  membersActiveHeading: "Miembros activos ({count})",
  membersInviteAction: "Invitar miembro",
  membersLoadFailed: "No se pudieron cargar los miembros",
  membersLoading: "Cargando miembros",
  membersPendingEmptyDescription:
    "Las invitaciones enviadas aparecen aquí hasta que se aceptan o caducan.",
  membersPendingEmptyTitle: "No hay invitaciones pendientes",
  membersPendingHeading: "Invitaciones pendientes",
  membersPendingLoadFailed: "No se pudieron cargar las invitaciones pendientes",
  membersPendingLoading: "Cargando invitaciones",
  orgBackToCampaign: "Volver a la campaña",
  orgCreateAction: "Crear organización",
  orgCreateBillingAvailable:
    "{count} de {limit} {orgNoun} usadas ({remaining} disponibles {scope}).",
  orgCreateBillingLimitReached:
    "Estás usando {count} de {limit} {orgNoun} {scope}. {nextStep}",
  orgCreateBusy: "Creando…",
  orgCreateErrorFallback:
    "Mailquilt no pudo crear la organización. Comprueba tu conexión e inténtalo de nuevo.",
  orgCreateGoalClientBrandsDesc: "Organizaciones separadas por marca.",
  orgCreateGoalClientBrandsLabel: "Marcas de clientes",
  orgCreateGoalLegend: "¿Con qué vas a empezar? (opcional)",
  orgCreateGoalMigrateDesc: "Traer contactos desde otra herramienta.",
  orgCreateGoalMigrateLabel: "Migrar una lista",
  orgCreateGoalNewsletterDesc: "Publicar ediciones periódicas para lectores.",
  orgCreateGoalNewsletterLabel: "Iniciar un boletín",
  orgCreateGoalOptional: "(opcional)",
  orgCreateGoalPrompt: "¿Con qué vas a empezar?",
  orgCreateGoalTransactionalDesc:
    "Enviar recibos, restablecimientos y alertas por API.",
  orgCreateGoalTransactionalLabel: "API transaccional",
  orgCreateHeardAboutHint: "Opcional. Nos ayuda a saber qué seguir creando.",
  orgCreateHeardAboutLabel: "¿Cómo conociste Mailquilt?",
  orgCreateHeardAboutPlaceholder: "ChatGPT, Google, GitHub o una amistad",
  orgCreateNameHint: "Suele ser el nombre de la marca o del boletín.",
  orgCreateNextStepOpenExtra:
    "Ve a Facturación para añadir organizaciones extra.",
  orgCreateNextStepOpenPaid:
    "Ve a Facturación para elegir un plan de pago con más organizaciones.",
  orgCreateNextStepOpenUpgrade:
    "Ve a Facturación para mejorar tu plan y tener más organizaciones.",
  orgCreateNextStepOpenUpgradeOrExtra:
    "Ve a Facturación para mejorar tu plan o añadir organizaciones extra.",
  orgCreateNextStepSupportExtra:
    "Contacta con soporte para añadir organizaciones extra.",
  orgCreateNextStepSupportUpgrade:
    "Contacta con soporte para mejorar o ajustar el límite de tu plan.",
  orgCreateNextStepSwitchExtra:
    "{switchPhrase} para añadir organizaciones extra.",
  orgCreateNextStepSwitchPaid:
    "{switchPhrase} para elegir un plan de pago con más organizaciones.",
  orgCreateNextStepSwitchUpgrade:
    "{switchPhrase} para mejorar tu plan y tener más organizaciones.",
  orgCreateNextStepSwitchUpgradeOrExtra:
    "{switchPhrase} para mejorar tu plan o añadir organizaciones extra.",
  orgCreateNoticeNextStepAgencyOpen:
    "Añade organizaciones extra en Facturación para crear otra.",
  orgCreateNoticeNextStepBetaOpen:
    "Elige un plan de pago en Facturación para crear más.",
  orgCreateNoticeNextStepBetaSupport:
    "Contacta con soporte para ajustar el límite de tu plan.",
  orgCreateNoticeNextStepBetaSwitch:
    "{switchPhrase} para elegir un plan de pago.",
  orgCreateNoticeNextStepUpgradeOpen:
    "Mejora tu plan en Facturación para crear más.",
  orgCreateOpenBillingAction: "Abrir facturación",
  orgCreateReadOnlyOpenError:
    "Tu cuenta de facturación está en solo lectura, así que no puedes crear una organización ahora mismo. Ve a Facturación para elegir o reactivar un plan.",
  orgCreateReadOnlyOpenNotice:
    "Tu cuenta de facturación está en solo lectura, así que no puedes crear una organización hasta elegir o reactivar un plan.",
  orgCreateReadOnlySupport:
    "Tu cuenta de facturación está en solo lectura, así que no puedes crear una organización ahora mismo. Contacta con soporte para elegir o reactivar un plan.",
  orgCreateReadOnlySwitch:
    "Tu cuenta de facturación está en solo lectura, así que no puedes crear una organización ahora mismo. {switchPhrase} para elegir o reactivar un plan.",
  orgCreateScopeBetaAvail: "en tu acceso beta",
  orgCreateScopeBetaLimit: "incluidas en tu acceso beta",
  orgCreateScopePlan: "en tu plan {plan}",
  orgCreateScopeTrialAvail: "en tu prueba",
  orgCreateScopeTrialLimit: "incluidas en tu prueba",
  orgCreateSwitchBillingGeneric: "Cambiar de organización y abrir facturación",
  orgCreateSwitchBillingNamed: "Cambiar a {organization} y abrir facturación",
  orgCreateSwitchPhraseGeneric:
    "Cambia a una organización de tu propia cuenta de facturación y abre Facturación",
  orgCreateSwitchPhraseNamed: "Cambia a {organization} y abre Facturación",
  orgDeleteAction: "Eliminar organización",
  orgDeleteTitle: "Eliminar organización",
  orgDeleteWarning:
    "Esta acción no se puede deshacer. Todos los propietarios reciben un correo al eliminar una organización.",
  orgNameAbout:
    "Se muestra en el selector lateral, los pies de correo y las invitaciones del equipo.",
  orgNameFieldLabel: "Nombre de la organización",
  orgNameReadOnlyNote:
    "Solo un propietario o administrador de la organización puede cambiar su nombre.",
  orgNameTitle: "Nombre de la organización",
  orgNewDialogDescription:
    "Crea una para cada marca o boletín. Sus contactos, campañas y ajustes de envío se mantienen separados.",
  orgNewDialogTitle: "Nueva organización",
  orgNounMany: "organizaciones",
  orgNounOne: "organización",
  orgPageDescription: "Se aplican a todos en {organization}",
  orgPageTitle: "Configuración",
  orgPostalAbout:
    "Las leyes antispam exigen indicar una dirección postal en cada correo de marketing, por lo que aparece al final de cada campaña.",
  orgPostalDialogDescription:
    "Las leyes antispam exigen incluir una dirección postal en cada correo de marketing. Los saltos de línea se convierten en comas en el pie.",
  orgPostalDialogFieldHelp:
    "Dirección física, apartado postal o buzón registrado.",
  orgPostalDialogSaveAction: "Guardar dirección postal",
  orgPostalDialogTitle: "Añadir dirección postal",
  orgPostalEmpty: "Aún no hay dirección postal.",
  orgPostalFieldDescription:
    "Dirección física, apartado postal o buzón registrado. Los saltos de línea pasan a comas en el correo.",
  orgPostalFieldLabel: "Dirección postal",
  orgPostalPreviewCaption: "Cómo termina cada campaña",
  orgPostalPreviewPlaceholder: "Tu dirección postal aparecerá aquí",
  orgPostalReadOnlyNote:
    "Solo un propietario o administrador de la organización puede cambiar la dirección postal.",
  orgPostalSaveErrorFallback:
    "Mailquilt no pudo guardar la dirección postal. Comprueba tu conexión e inténtalo de nuevo.",
  orgPostalSavedToast: "Dirección postal guardada",
  orgPostalTitle: "Dirección postal",
  orgRecipientAbout:
    "Define el idioma y la dirección de escritura de los pies de correo, confirmaciones y páginas públicas. Añade avisos legales regionales si lo necesitas.",
  orgRecipientGrievanceLabel:
    "Contacto o URL del responsable de reclamaciones (opcional)",
  orgRecipientGrievanceReadOnly:
    "Contacto o URL del responsable de reclamaciones",
  orgRecipientInsertImpressum: "Insertar plantilla Impressum § 5 DDG",
  orgRecipientLegalFooterLabel: "Pie legal / Impressum",
  orgRecipientLocaleHelper:
    "Se aplica a correos para destinatarios y páginas públicas. No cambia el idioma del panel.",
  orgRecipientLocaleLabel: "Idioma del destinatario",
  orgRecipientLocaleRtlHelper:
    "La escritura de derecha a izquierda está activa en pies de correo, confirmaciones y páginas públicas.",
  orgRecipientNoLegalFooter: "Sin pie legal definido.",
  orgRecipientNotSet: "Sin definir",
  orgRecipientPrivacyUrlLabel: "URL del aviso de privacidad (opcional)",
  orgRecipientPrivacyUrlReadOnly: "URL del aviso de privacidad",
  orgRecipientReadOnlyNote:
    "Solo un propietario o administrador puede cambiar el idioma del destinatario y el pie legal.",
  orgRecipientTitle: "Idioma del destinatario y pie legal",
  orgSaving: "Guardando…",
  orgTabAddressChecks: "Direcciones",
  orgTabAiAgents: "IA y agentes",
  orgTabApiKeys: "Claves API",
  orgTabBrandKit: "Kit de marca",
  orgTabGeneral: "General",
  orgTabIncomingWebhooks: "Webhooks entrantes",
  orgTabMembers: "Miembros",
  orgTabOutboundWebhooks: "Webhooks salientes",
  orgTabSecurity: "Seguridad",
  orgTrackingAbout:
    "Los enlaces con seguimiento y píxeles de apertura usan este dominio en lugar de la dirección de la app. Requerido en instancias alojadas.",
  orgTrackingActionManage: "Administrar",
  orgTrackingActionSetUp: "Configurar dominio de seguimiento",
  orgTrackingActionVerifyDns: "Verificar DNS",
  orgTrackingActionViewDetails: "Ver detalles",
  orgTrackingAwaitingCname: "Esperando CNAME",
  orgTrackingDnsMismatch: "DNS no coincide",
  orgTrackingNotConfigured: "Sin configurar",
  orgTrackingTitle: "Dominio de seguimiento",
  orgTrackingVerified: "Verificado",
  orgTransactionalAbout:
    "Elige cuánto tiempo conserva Mailquilt el HTML, texto plano y adjuntos tras la entrega para reenviar mensajes fallidos. Los metadatos y rebotes siempre se conservan.",
  orgTransactionalDayMany: "{count} días",
  orgTransactionalDayOne: "{count} día",
  orgTransactionalDaysUnit: "días",
  orgTransactionalImmediateRedact: "Eliminación inmediata al entregar",
  orgTransactionalReadOnlyNote:
    "Solo un propietario o administrador puede cambiar la retención de contenido transaccional.",
  orgTransactionalRetentionLabel: "Retención del contenido (0–365 días)",
  orgTransactionalRetentionShort: "Retención del contenido",
  orgTransactionalTitle: "Mensajes transaccionales",
  orgTwoFactorGateAccessibleNo2fa: "Sigue accesible sin 2FA",
  orgTwoFactorGateAlsoRequire2fa: "También exigen 2FA",
  orgTwoFactorGateDescription:
    "Esta organización exige autenticación en dos pasos mediante app para sesiones del navegador y permisos OAuth de MCP.",
  orgTwoFactorGateLeaveAction: "Salir de la organización",
  orgTwoFactorGateLeaveDesc:
    "Perderás el acceso a {organization} de inmediato. Un propietario tendrá que volver a invitarte si deseas regresar.",
  orgTwoFactorGateLeaveErrorFallback:
    "Mailquilt no pudo sacarte de esta organización. Comprueba tu conexión e inténtalo de nuevo.",
  orgTwoFactorGateLeaveErrorLastOwner:
    "No puedes salir porque eres el último propietario o el titular de la cuenta de facturación. Configura 2FA primero para gestionar la propiedad o transferir la facturación.",
  orgTwoFactorGateLeaveTitle: "¿Salir de {organization}?",
  orgTwoFactorGateLeaving: "Saliendo…",
  orgTwoFactorGateLeftToast: "Has salido de {organization}",
  orgTwoFactorGateNoOtherOrgs: "No hay otras organizaciones en esta cuenta",
  orgTwoFactorGateOtherOrgs: "Otras organizaciones",
  orgTwoFactorGateSignOut: "Cerrar sesión",
  orgTwoFactorGateSignOutError:
    "No se pudo cerrar sesión. Comprueba tu conexión e inténtalo de nuevo.",
  orgTwoFactorGateSignedInAs: "Sesión iniciada como",
  orgTwoFactorGateStayAction: "Seguir en la organización",
  orgTwoFactorGateSwitchOrg: "Cambiar organización",
  orgTwoFactorGateYourStatus: "Tu estado de 2FA",
  orgsUnavailableDescription:
    "Nada en tu cuenta ha cambiado. Comprueba tu conexión e inténtalo de nuevo.",
  orgsUnavailableTitle: "No se pudieron cargar tus organizaciones",
  outboundTabDeliveries: "Entregas salientes",
  outboundTabDeliveriesShort: "Entregas",
  outboundTabEndpoints: "Endpoints",
  outboundTabFailed: "Trabajos fallidos",
  outboundTabFailedCount: "Trabajos fallidos ({count})",
  outboundTabFailedShort: "Fallidos",
  outboundTabFailedShortCount: "Fallidos ({count})",
  outboundTabProviders: "Webhooks de proveedores",
  outboundTabProvidersShort: "Proveedores",
  outboundWebhooksAddAction: "Añadir endpoint",
  outboundWebhooksEmptyDescription:
    "Envía eventos HTTPS firmados con HMAC-SHA256 a tu servidor, Zapier, Make, n8n o Activepieces cuando cambien contactos, campañas o correos transaccionales.",
  outboundWebhooksEmptyTitle: "Aún no hay webhooks salientes",
  outboundWebhooksLoadFailed: "No se pudieron cargar los webhooks salientes",
  outboundWebhooksLoading: "Cargando webhooks salientes",
  pendingInvitesAcceptAction: "Aceptar invitación",
  pendingInvitesAcceptAria: "Aceptar invitación a {organization}",
  pendingInvitesCreateHeading: "O crea tu propia organización",
  pendingInvitesCreateSubtitle:
    "Reúne los contactos, campañas y ajustes de envío de una marca.",
  pendingInvitesErrorAlreadyMember: "Ya eres miembro de esta organización.",
  pendingInvitesErrorExpired: "Esta invitación ha caducado o fue revocada.",
  pendingInvitesErrorFallback:
    "Mailquilt no pudo aceptar esta invitación. Comprueba tu conexión e inténtalo de nuevo.",
  pendingInvitesHeadingManyPrefix: "Tienes {count} invitaciones ",
  pendingInvitesHeadingOnePrefix: "Tienes una invitación ",
  pendingInvitesHeadingTone: "pendiente",
  pendingInvitesJoinErrorTitle: "No se pudo unir a {organization}",
  pendingInvitesJoinedToast: "Te uniste a {organization}",
  pendingInvitesJoining: "Uniéndose…",
  pendingInvitesRoleExpires: "{role}, caduca el {date}",
  pendingInvitesSubtitle:
    "Acepta para unirte ahora mismo o crea tu propia organización abajo.",
  pendingInvitesWelcome: "Te damos la bienvenida, {firstName}.",
  prefCenterAbout:
    "Controla los botones de pausa temporal, las opciones de frecuencia y la marca mostradas en las páginas públicas.",
  prefCenterBrandLogoLabel: "Logotipo del kit de marca",
  prefCenterBrandLogoSwitch:
    "Mostrar logotipo del kit de marca en preferencias, baja y confirmación",
  prefCenterFrequencyLabel: "Selector de frecuencia",
  prefCenterFrequencySwitch:
    "Mostrar selector de frecuencia (Todas las novedades, Resumen semanal, Destacados mensuales)",
  prefCenterHidden: "Oculto",
  prefCenterSavedToast: "Configuración del centro de preferencias guardada",
  prefCenterShown: "Visible",
  prefCenterSnoozeDays: "{days} días",
  prefCenterSnoozePresets: "Opciones de pausa",
  prefCenterSnoozePresetsHelp:
    "Elige qué duraciones de pausa temporal aparecen en el centro de preferencias.",
  prefCenterSnoozeRequiredError: "Elige al menos una duración de pausa.",
  prefCenterTitle: "Centro de preferencias",
  providersBadgeCampaignsDefault: "Predet. campañas",
  providersBadgeDefault: "Predeterminado",
  providersBadgeTransactionalDefault: "Predet. transaccional",
  providersBadgeTransactionalOnly: "Solo transaccional",
  providersColActions: "Acciones",
  providersColName: "Nombre",
  providersColSecurity: "Seguridad",
  providersColSendsAs: "Envía como",
  providersColServer: "Servidor",
  providersConnectAction: "Conectar proveedor",
  providersConnectBusy: "Conectando…",
  providersConnectPageDescription:
    "Verifica credenciales, importa ajustes de dominio automáticamente cuando estén disponibles y envía un correo de prueba.",
  providersConnectPageTitle: "Conectar proveedor",
  providersConnectedCount: "{count} conectado(s)",
  providersDeleteAction: "Eliminar conexión",
  providersDeleteDescLettermint:
    "{organization} ya no podrá enviar a través de ella y se borrarán el token API de Lettermint y el secreto de firma de webhooks. Esta acción no se puede deshacer.",
  providersDeleteDescMailgun:
    "{organization} ya no podrá enviar a través de ella y se borrarán la clave API y la clave de firma de webhooks. Esta acción no se puede deshacer.",
  providersDeleteDescNoSecret:
    "{organization} ya no podrá enviar a través de ella. Esta acción no se puede deshacer.",
  providersDeleteDescPostmark:
    "{organization} ya no podrá enviar a través de ella y se borrarán el token API de servidor y el secreto de webhook. Esta acción no se puede deshacer.",
  providersDeleteDescSendgrid:
    "{organization} ya no podrá enviar a través de ella y se borrarán la clave API y la clave de verificación de Event Webhook. Esta acción no se puede deshacer.",
  providersDeleteDescSesKey:
    "{organization} ya no podrá enviar a través de ella y se borrará su clave de acceso guardada. Esta acción no se puede deshacer.",
  providersDeleteDescSmtpAuth:
    "{organization} ya no podrá enviar a través de ella y se borrarán su usuario y contraseña guardados. Esta acción no se puede deshacer.",
  providersDeleteErrorFallback:
    "Mailquilt no pudo confirmar la eliminación de {name}. Inténtalo de nuevo.",
  providersDeleteErrorNotFound:
    "Esta conexión ya no existe. Puede que alguien la haya eliminado.",
  providersDeleteErrorRole:
    "Solo un propietario o administrador puede eliminar una conexión de proveedor.",
  providersDeleteTitle: "¿Eliminar {name}?",
  providersDeletedToast: "{name} eliminada",
  providersEditConnectionTitle: "Editar {name}",
  providersEditPageTitle: "Editar conexión",
  providersEmptyDescriptionAdmin:
    "Conecta Amazon SES, Lettermint, Mailgun, Postmark, SendGrid o tu servidor SMTP.",
  providersEmptyDescriptionMember:
    "Pide a un administrador o propietario que conecte un proveedor de envío.",
  providersEmptyTitle: "Aún no hay proveedores conectados",
  providersGoToProviders: "Ir a Proveedores",
  providersLoadFailed: "No se pudieron cargar tus proveedores",
  providersLoading: "Cargando proveedores",
  providersMenuBounces: "Rebotes y quejas",
  providersMenuMakeCampaignDefault: "Usar por defecto en campañas",
  providersMenuMakeTransactionalDefault: "Usar por defecto en transaccional",
  providersPageDescription:
    "{organization} envía a través de estos proveedores a su tarifa directa. Mailquilt nunca envía tus correos por su cuenta.",
  providersPageTitle: "Proveedores",
  providersSendTestAction: "Enviar prueba",
  providersTestAcceptedPrefix: "Debería llegar a ",
  providersTestAcceptedSuffix:
    " en un minuto, con el asunto “{subject}”. Si no aparece, revisa la carpeta de spam.",
  providersTestAcceptedTitle: "{name} aceptó el correo",
  providersTestCopyMessageId: "Copiar ID del mensaje",
  providersTestCredsUnreadableFix:
    "Vuelve a introducir las credenciales de la conexión e inténtalo de nuevo. No se envió ningún correo.",
  providersTestCredsUnreadableTitle:
    "Mailquilt no pudo leer las credenciales guardadas",
  providersTestDescription:
    "Un correo a través de {name}, desde {email}, para comprobar que llega.",
  providersTestDetailServerSaid: "Respuesta del servidor",
  providersTestDetailWentWrong: "Qué salió mal",
  providersTestMessageIdTrigger: "ID del mensaje",
  providersTestNotFoundFix:
    "Alguien la eliminó. Recarga la página para ver tus conexiones.",
  providersTestNotFoundTitle: "Esta conexión ya no existe",
  providersTestRateLimitedFixMany: "Inténtalo de nuevo en {minutes} minutos.",
  providersTestRateLimitedFixOne: "Inténtalo de nuevo en 1 minuto.",
  providersTestRateLimitedTitle:
    "Has enviado {max} correos de prueba en los últimos {minutes} minutos",
  providersTestReadOnlyFix:
    "Ve a Facturación para elegir o reactivar un plan y vuelve a enviar correos de prueba.",
  providersTestReadOnlyTitle: "Esta organización está en solo lectura",
  providersTestRoleFix:
    "Pide a un administrador o propietario que envíe correos de prueba a través de este proveedor.",
  providersTestRoleTitle:
    "Solo un propietario o administrador puede enviar correos de prueba",
  providersTestSendAction: "Enviar",
  providersTestSendAgainAction: "Enviar de nuevo",
  providersTestSendToLabel: "Enviar a",
  providersTestServerUnreachableFix:
    "Comprueba tu conexión e inténtalo de nuevo.",
  providersTestServerUnreachableTitle:
    "Mailquilt no pudo conectar con el servidor",
  providersTestSignedOutFix: "Vuelve a iniciar sesión e inténtalo de nuevo.",
  providersTestSignedOutTitle: "Se cerró tu sesión",
  providersTestSuspendedFix:
    "Contacta con el administrador de tu instancia para levantar la suspensión antes de enviar correos de prueba.",
  providersTestSuspendedTitle: "El envío de esta organización está suspendido",
  providersTestTitle: "Enviar un correo de prueba",
  publicPagesDomainAddCloudflare: "Añadir CNAME a Cloudflare",
  publicPagesDomainAddCnameHelp:
    "Añade este registro CNAME en {provider}. Hasta verificarse, los enlaces para destinatarios seguirán usando la URL predeterminada de Mailquilt.",
  publicPagesDomainChangeAction: "Cambiar",
  publicPagesDomainChangeDomainAction: "Cambiar dominio",
  publicPagesDomainCheckedInline: " Comprobado {when}.",
  publicPagesDomainCheckedRecheckNote:
    "Comprobado {when}. Vuelve a comprobar cada minuto mientras esta página permanezca abierta.",
  publicPagesDomainCheckedSuffix: ". Comprobado {when}.",
  publicPagesDomainCheckingDns: "Comprobando registros DNS…",
  publicPagesDomainCloudflareHintPrefix:
    "¿Usas Cloudflare? Pon el estado del proxy en ",
  publicPagesDomainCloudflareHintStrong: "Solo DNS (nube gris)",
  publicPagesDomainCloudflareHintSuffix:
    " para que Mailquilt pueda verificar el CNAME y aprovisionar HTTPS.",
  publicPagesDomainCnameNameLabel: "Nombre CNAME",
  publicPagesDomainCnamePointsTo: "El CNAME apunta a ",
  publicPagesDomainCnameTargetLabel: "Destino CNAME",
  publicPagesDomainDescription:
    "Sirve formularios de suscripción, centros de preferencias, baja, confirmación y páginas de archivo web desde tu propio subdominio.",
  publicPagesDomainDnsCheckFailedTitle: "Error al comprobar DNS",
  publicPagesDomainExpectedCnameTarget: "Destino CNAME esperado: ",
  publicPagesDomainFieldHelpDistinct:
    "Usa un subdominio dedicado distinto de tu dominio de seguimiento ({trackingDomain}).",
  publicPagesDomainFieldHelpNoTracking:
    "Usa un subdominio dedicado como pages.tudominio.com. No reutilices tu dominio raíz ni un host que ya sirva un sitio web.",
  publicPagesDomainFieldHelpPointPrefix: "Apunta el nuevo subdominio a ",
  publicPagesDomainFieldHelpPointSuffix: " después de guardar.",
  publicPagesDomainFieldLabel: "Dominio de páginas públicas",
  publicPagesDomainLoadFailed:
    "No se pudo cargar la configuración del dominio de páginas públicas",
  publicPagesDomainLoading: "Cargando dominio de páginas públicas",
  publicPagesDomainMatchesTrackingError:
    "El dominio de páginas públicas debe ser distinto de tu dominio de seguimiento. Elige otro subdominio.",
  publicPagesDomainMemberEmpty:
    "No hay dominio de páginas públicas configurado",
  publicPagesDomainMemberPendingHelp:
    "Las páginas públicas siguen usando la URL predeterminada de Mailquilt hasta completar la verificación DNS.",
  publicPagesDomainMemberReadOnly:
    "Solo un propietario o administrador puede cambiar el dominio de páginas públicas.",
  publicPagesDomainNotVerifiedDesc:
    "El registro CNAME aún no coincide. Los cambios DNS pueden tardar unos minutos.",
  publicPagesDomainNotVerifiedToast: "DNS aún sin verificar",
  publicPagesDomainPageTitle: "Dominio de páginas públicas",
  publicPagesDomainPreviewHeading: "URLs públicas alojadas en este dominio",
  publicPagesDomainRemoveAction: "Quitar dominio",
  publicPagesDomainRemoveDesc:
    "Las páginas públicas en {domain} dejarán de servirse de inmediato y los nuevos correos usarán la URL predeterminada de Mailquilt.",
  publicPagesDomainRemoveDialogTitle: "Quitar dominio de páginas públicas",
  publicPagesDomainRemoveErrorFallback:
    "Mailquilt no pudo quitar el dominio de páginas públicas. Comprueba tu conexión e inténtalo de nuevo.",
  publicPagesDomainRemoveFallbackDesc:
    "¿Quitar este dominio personalizado de páginas públicas?",
  publicPagesDomainRemovedToast: "Dominio de páginas públicas eliminado",
  publicPagesDomainRemovedToastDesc:
    "Las páginas públicas ahora usan la URL predeterminada de Mailquilt.",
  publicPagesDomainRemoving: "Quitando…",
  publicPagesDomainResetWarningPrefix: "Dejar de usar ",
  publicPagesDomainResetWarningSuffix:
    " reinicia la verificación. Los nuevos enlaces volverán a la URL predeterminada de Mailquilt hasta verificar el nuevo subdominio.",
  publicPagesDomainResetWarningTitle:
    "Cambiar este dominio reinicia la verificación",
  publicPagesDomainSaveAction: "Guardar dominio",
  publicPagesDomainSaveErrorFallback:
    "Mailquilt no pudo guardar el dominio de páginas públicas. Comprueba tu conexión e inténtalo de nuevo.",
  publicPagesDomainSavedToast: "Dominio de páginas públicas guardado",
  publicPagesDomainSavedToastDesc:
    "Guardado {domain}. Añade el registro CNAME abajo y verifica DNS.",
  publicPagesDomainShowFullHostname: "Mostrar nombre completo",
  publicPagesDomainShowHostOnly: "Mostrar solo la etiqueta de host",
  publicPagesDomainStatusNotConfigured: "Sin configurar",
  publicPagesDomainStatusPending: "Pendiente de verificación",
  publicPagesDomainStatusVerified: "Verificado",
  publicPagesDomainStep1Title: "Elegir un subdominio",
  publicPagesDomainStep2Title: "Añadir el registro CNAME y verificar DNS",
  publicPagesDomainStep2WaitHelp:
    "Guarda tu subdominio en el paso 1 para obtener el registro CNAME que añadirás en tu proveedor DNS.",
  publicPagesDomainStepSrDone: "Paso {number}, completado: ",
  publicPagesDomainStepSrLater: "Paso {number}: ",
  publicPagesDomainStepSrNext: "Paso {number}, siguiente: ",
  publicPagesDomainStepSrWaiting: "Paso {number}, pendiente: ",
  publicPagesDomainTargetUnavailable:
    "No disponible ahora mismo. Ejecuta Verificar DNS o contacta con el administrador de tu instancia.",
  publicPagesDomainUnavailableError:
    "Ese dominio no está disponible. Puede estar reservado o ya en uso por otra organización.",
  publicPagesDomainVerifiedToast: "Dominio de páginas públicas verificado",
  publicPagesDomainVerifyAction: "Verificar DNS",
  publicPagesDomainVerifyErrorFallback:
    "Mailquilt no pudo comprobar DNS ahora mismo. Comprueba tu conexión e inténtalo de nuevo.",
  publicPagesDomainVerifyRequiredError:
    "Guarda primero un dominio de páginas públicas y luego verifica DNS.",
  publicPagesDomainVerifyRoleError:
    "Solo un propietario o administrador puede verificar el dominio de páginas públicas.",
  publicPagesDomainVerifying: "Verificando DNS…",
  publicPagesDomainWaitingCname:
    "Esperando registro CNAME. Aún no se ha encontrado.",
  publicPagesDomainWrongTargetFoundPrefix: "CNAME encontrado apuntando a ",
  publicPagesDomainWrongTargetTitle: "El CNAME apunta al destino incorrecto",
  publicPagesDomainWrongTargetUpdatePrefix: ". Actualízalo a ",
  publicPagesDomainYourDnsProvider: "tu proveedor DNS",
  roleAdmin: "Administrador",
  roleMember: "Miembro",
  roleOwner: "Propietario",
  securityEnforced: "Obligatorio",
  securityLogClearFilter: "Limpiar filtro",
  securityLogEmptyTitle: "Aún no hay eventos de seguridad",
  securityLogFilterLabel: "Filtrar por tipo de evento",
  securityLogLoadFailed: "No se pudo cargar el registro de seguridad",
  securityLogLoading: "Cargando registro de seguridad",
  securityLogNoMatchesTitle: "Sin eventos de seguridad coincidentes",
  securityLogRestrictedDescription:
    "Solo los propietarios de la organización pueden ver el registro de seguridad de {days} días.",
  securityLogRestrictedTitle: "Registro de seguridad restringido",
  securityLogTitle: "Registro de seguridad",
  securityNotEnrolled: "Sin activar",
  securityOptional: "Opcional",
  securityOrgPolicyLabel: "Política de la organización",
  securityRequire2faLabel:
    "Exigir autenticación en dos pasos para todos los miembros",
  securitySetUp2fa: "Configurar 2FA",
  securityTrackingPrivacyAbout:
    "Política predeterminada de medición de aperturas y clics cuando un contacto no tiene preferencia explícita, más webhooks de revocación de Consent Manager.",
  securityTrackingPrivacyAboutShort:
    "Política predeterminada de privacidad de seguimiento y webhooks de revocación de Consent Manager de esta organización.",
  securityTrackingPrivacyLegend:
    "Perfil predeterminado de privacidad de seguimiento",
  securityTrackingPrivacyStandard: "Estándar",
  securityTrackingPrivacyStrict: "Estricto (desactivado por defecto)",
  securityTrackingPrivacyTitle:
    "Privacidad de seguimiento y retirada del consentimiento",
  securityTwoFactorAbout:
    "Exige autenticación en dos pasos mediante app para sesiones del navegador y permisos OAuth de MCP.",
  securityTwoFactorTitle: "Autenticación en dos pasos",
  securityYourTwoFactorLabel: "Tu 2FA de cuenta",
  trackingDomainAddCloudflare: "Añadir CNAME a Cloudflare",
  trackingDomainChangeAction: "Cambiar dominio",
  trackingDomainClearAction: "Quitar dominio",
  trackingDomainDnsName: "Nombre",
  trackingDomainDnsOnly: "Solo DNS",
  trackingDomainDnsProxy: "Estado del proxy",
  trackingDomainDnsTarget: "Destino",
  trackingDomainDnsType: "Tipo",
  trackingDomainFieldLabel: "Dominio de seguimiento",
  trackingDomainKeepCurrentAction: "Mantener dominio actual",
  trackingDomainLoadFailed:
    "No se pudo cargar la configuración del dominio de seguimiento",
  trackingDomainLoading: "Cargando dominio de seguimiento",
  trackingDomainNotConfiguredMember:
    "No hay dominio de seguimiento configurado",
  trackingDomainPageTitle: "Dominio de seguimiento",
  trackingDomainSaveAction: "Guardar dominio",
  trackingDomainSaveResetAction: "Guardar y reiniciar verificación",
  trackingDomainStep1SavedTitle: "Host de seguimiento guardado",
  trackingDomainStep1Title: "Elegir un dominio de seguimiento",
  trackingDomainStep2Title: "Apuntar tu registro CNAME",
  transferAction: "Transferir propiedad",
  transferAwaitingAcceptance: "Pendiente de aceptación",
  transferCancelAction: "Cancelar transferencia",
  transferPendingTitle: "Transferencia de propiedad pendiente",
  transferReceivingOwnerLabel: "Nuevo propietario",
  transferStatusLabel: "Estado",
  transferTitle: "Transferir propiedad",
  twoFactorRequiredTitle: "Autenticación en dos pasos obligatoria",
  twoFactorSetUpAction: "Configurar autenticación en dos pasos",
} as const satisfies SettingsMessages;
