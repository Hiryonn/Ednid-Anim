// Titres français officiels des épisodes, par id AniList puis par numéro. Quand un animé est ici, ses titres
// remplacent la traduction automatique ; un titre donné à la main (titres.txt, Release) reste prioritaire.
const TITRES = {
  // A Certain Scientific Accelerator (source : AlloCiné)
  104463: [
    'Accelerator, l\'esper nº 1 de la Cité académique',
    'Necromancer',
    'Numbers – La marque des quatre périls',
    'Third number – Âme fictive, kato',
    'DA – Les ténèbres de la milice',
    'Scavengers – La troupe de charognards',
    'Download – Limite de temps',
    'Friend – Hirumi',
    'Memory of death – Les 10 031 morts',
    'Catastrophe – L\'éveil',
    'Perfect golem – L\'être parfait',
    'Ce qui doit être protégé',
  ],
};

// Titre de l'épisode `number`, ou '' si la saison n'est pas dans la liste (ou n'a pas cet épisode).
const titreFr = (anilistId, number) => (TITRES[anilistId] || [])[number - 1] || '';

module.exports = { titreFr, TITRES };
