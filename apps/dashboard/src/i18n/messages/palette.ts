import { defineMessages } from "../define";

/** Messages for the command palette. English is the source of truth; he/es must match its keys. */
export const palette = defineMessages({
  en: {
    groupNavigate: "Navigate",
    groupVentures: "Ventures",
    groupActions: "Actions",
    groupPreferences: "Preferences",
    noResults: "No matches. Try “approvals”, a venture name, or “language”.",
    footerNavigate: "navigate",
    footerSelect: "select",
    footerClose: "close",
    switchLanguage: "Switch language to {language}",
    switchAccent: "Appearance: {accent}",
    openVenture: "Open {name}",
  },
  he: {
    groupNavigate: "ניווט",
    groupVentures: "מיזמים",
    groupActions: "פעולות",
    groupPreferences: "העדפות",
    noResults: "אין התאמות. נסו \"אישורים\", שם מיזם, או \"שפה\".",
    footerNavigate: "ניווט",
    footerSelect: "בחירה",
    footerClose: "סגירה",
    switchLanguage: "החלפת שפה ל{language}",
    switchAccent: "מראה: {accent}",
    openVenture: "פתיחת {name}",
  },
  es: {
    groupNavigate: "Navegar",
    groupVentures: "Proyectos",
    groupActions: "Acciones",
    groupPreferences: "Preferencias",
    noResults: "Sin resultados. Prueba «aprobaciones», el nombre de un proyecto o «idioma».",
    footerNavigate: "navegar",
    footerSelect: "seleccionar",
    footerClose: "cerrar",
    switchLanguage: "Cambiar idioma a {language}",
    switchAccent: "Apariencia: {accent}",
    openVenture: "Abrir {name}",
  },
});
