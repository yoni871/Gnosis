// Doctrine registry for the Trace the Doctrine homepage.
//
// Preview doctrines have a study workspace (route
// /trace-the-doctrine/<id>) fed only by research records that pass
// the publication gate; planned doctrines are categories only, with
// no workspace. Descriptions are brief, neutral category summaries —
// they make no research claims and name no sources. Keep them that
// way until a study is actually published.

export const DOCTRINES = [
    {
        id: "trinity",
        numeral: "I",
        title: "The Trinity",
        description: "One God in three persons — Father, Son, and Holy Spirit.",
        keywords: ["god", "three persons", "father", "son", "holy spirit", "nicene", "council"],
        featured: true,
        status: "preview",
        categories: [
            { id: "t1", label: "T1 · One God, the Father" },
            { id: "t2", label: "T2 · Old Testament plurality" },
            { id: "t3", label: "T3 · Promised Son and divine ruler" },
            { id: "t4", label: "T4 · Son before creation" },
            { id: "t5", label: "T5 · Son fully God" },
            { id: "t6", label: "T6 · Father and Son: distinct yet one" },
            { id: "t7", label: "T7 · Holy Spirit: divine person" },
            { id: "t8", label: "T8 · Spirit proceeds and is sent" },
            { id: "t9", label: "T9 · Three named together" },
            { id: "t10", label: "T10 · Three at work together" },
        ],
    },
    {
        id: "incarnation",
        numeral: "II",
        title: "The Incarnation",
        description: "The Son of God taking on human nature in Jesus Christ.",
        keywords: ["jesus", "christ", "human nature", "son of god", "nativity"],
        featured: false,
        status: "planned",
    },
    {
        id: "salvation",
        numeral: "III",
        title: "Salvation",
        description: "How God rescues and restores humanity through Christ.",
        keywords: ["grace", "faith", "redemption", "atonement", "justification", "soteriology"],
        featured: false,
        status: "preview",
        categories: [
            { id: "s1", label: "S1 · The need: sin, death, and wrath" },
            { id: "s2", label: "S2 · Election and predestination" },
            { id: "s3", label: "S3 · Grace and calling" },
            { id: "s4", label: "S4 · Regeneration: new birth, new creation" },
            { id: "s5", label: "S5 · Repentance and faith" },
            { id: "s6", label: "S6 · Justification" },
            { id: "s7", label: "S7 · Adoption and union with Christ" },
            { id: "s8", label: "S8 · Sanctification" },
            { id: "s9", label: "S9 · Perseverance, assurance, and warning" },
            { id: "s10", label: "S10 · Glorification and final salvation" },
        ],
    },
    {
        id: "holy-spirit",
        numeral: "IV",
        title: "The Holy Spirit",
        description: "The Spirit's person and work in Scripture and the Church.",
        keywords: ["spirit", "pentecost", "gifts", "sanctification"],
        featured: false,
        status: "planned",
    },
    {
        id: "church",
        numeral: "V",
        title: "The Church",
        description: "The people of God gathered, sent, and sustained through history.",
        keywords: ["congregation", "sacraments", "mission"],
        featured: false,
        status: "planned",
    },
    {
        id: "resurrection",
        numeral: "VI",
        title: "The Resurrection",
        description: "Christ's rising from the dead and the hope it gives believers.",
        keywords: ["easter", "empty tomb", "eternal life", "hope"],
        featured: false,
        status: "planned",
    },
    {
        id: "christology",
        numeral: "VII",
        title: "Christology",
        description: "Who Jesus Christ is and what he did — his person and work.",
        keywords: ["christology", "jesus christ", "person of christ", "two natures"],
        featured: false,
        status: "preview",
        categories: [
            { id: "c1", label: "C1 · Pre-existence and deity of the Son" },
            { id: "c2", label: "C2 · Messianic promise and anticipation" },
            { id: "c3", label: "C3 · Incarnation and virgin birth" },
            { id: "c4", label: "C4 · True humanity and sinlessness" },
            { id: "c5", label: "C5 · Two natures, one person" },
            { id: "c6", label: "C6 · Offices: prophet, priest, and king" },
            { id: "c7", label: "C7 · Atonement: the death of Christ" },
            { id: "c8", label: "C8 · Resurrection and appearances" },
            { id: "c9", label: "C9 · Ascension, session, and intercession" },
            { id: "c10", label: "C10 · Return and judgment" },
        ],
    },
    {
        id: "ecclesiology",
        numeral: "VIII",
        title: "The Church (Ecclesiology)",
        description: "The people of God — gathered, ordered, fed, and sent through history.",
        keywords: ["ecclesiology", "church", "baptism", "lord's supper", "ministry", "unity"],
        featured: false,
        status: "preview",
        categories: [
            { id: "e1", label: "E1 · God's people: Israel and the church" },
            { id: "e2", label: "E2 · Founded by Christ, built on the apostles" },
            { id: "e3", label: "E3 · Nature and marks of the church" },
            { id: "e4", label: "E4 · Entering and belonging" },
            { id: "e5", label: "E5 · Gathered worship" },
            { id: "e6", label: "E6 · Baptism and the Lord's Supper" },
            { id: "e7", label: "E7 · Ministry, office, and gifts" },
            { id: "e8", label: "E8 · Order, discipline, and unity" },
            { id: "e9", label: "E9 · Mission, witness, and common life" },
            { id: "e10", label: "E10 · Church, kingdom, and the age to come" },
        ],
    },
    {
        id: "pneumatology",
        numeral: "IX",
        title: "The Holy Spirit (Pneumatology)",
        description: "The Holy Spirit — his person, sending, and work in believers and the Church.",
        keywords: ["pneumatology", "holy spirit", "pentecost", "gifts", "filioque", "indwelling"],
        featured: false,
        status: "preview",
        categories: [
            { id: "p1", label: "P1 · The Spirit in creation and Israel" },
            { id: "p2", label: "P2 · Promise of the Spirit" },
            { id: "p3", label: "P3 · The Spirit and Jesus" },
            { id: "p4", label: "P4 · The Spirit is a divine person" },
            { id: "p5", label: "P5 · Sent by the Father and the Son" },
            { id: "p6", label: "P6 · Pentecost and outpouring" },
            { id: "p7", label: "P7 · New birth, indwelling, sealing" },
            { id: "p8", label: "P8 · Sanctification and fruit" },
            { id: "p9", label: "P9 · Gifts of the Spirit" },
            { id: "p10", label: "P10 · Guidance, witness, and the age to come" },
        ],
    },
    {
        id: "eschatology",
        numeral: "X",
        title: "The Last Things (Eschatology)",
        description: "The last things — Christ's return, resurrection, judgment, and the new creation.",
        keywords: ["eschatology", "last things", "return of christ", "final judgment", "new heavens and new earth", "millennium"],
        featured: false,
        status: "preview",
        categories: [
            { id: "l1", label: "L1 · Promise: the day of the LORD and the age to come" },
            { id: "l2", label: "L2 · The kingdom already and not yet" },
            { id: "l3", label: "L3 · Death and the intermediate state" },
            { id: "l4", label: "L4 · Signs, tribulation, and watchfulness" },
            { id: "l5", label: "L5 · The return of Christ" },
            { id: "l6", label: "L6 · The resurrection of the dead" },
            { id: "l7", label: "L7 · The final judgment" },
            { id: "l8", label: "L8 · Eternal punishment" },
            { id: "l9", label: "L9 · New heavens and new earth" },
            { id: "l10", label: "L10 · Eternal life and the consummation" },
        ],
    },
    {
        id: "scripture",
        numeral: "XI",
        title: "Scripture (Bibliology)",
        description: "God's word spoken and written — revelation, inspiration, canon, authority, and use.",
        keywords: ["scripture", "bibliology", "canon", "inspiration", "authority of scripture", "sola scriptura"],
        featured: false,
        status: "preview",
        categories: [
            { id: "b1", label: "B1 · God speaks: revelation" },
            { id: "b2", label: "B2 · The written word given and guarded" },
            { id: "b3", label: "B3 · Jesus and the Scriptures" },
            { id: "b4", label: "B4 · Apostolic witness and writings" },
            { id: "b5", label: "B5 · Inspiration: God-breathed" },
            { id: "b6", label: "B6 · Canon: the writings recognized" },
            { id: "b7", label: "B7 · Authority and truth" },
            { id: "b8", label: "B8 · Clarity and sufficiency" },
            { id: "b9", label: "B9 · Reading, interpreting, teaching" },
            { id: "b10", label: "B10 · Power and purpose" },
        ],
    },
    {
        id: "angels",
        numeral: "XII",
        title: "Angels (Angelology)",
        description: "The heavenly hosts — created messengers and ministers, the angel of the LORD, fallen angels and demons, and angels at the last things.",
        keywords: ["angels", "angelology", "heavenly hosts", "archangel", "michael", "gabriel", "demons", "fallen angels"],
        featured: false,
        status: "preview",
        categories: [
            { id: "a1", label: "A1 · Created hosts: the heavenly court" },
            { id: "a2", label: "A2 · Nature, kinds, and names" },
            { id: "a3", label: "A3 · The angel of the LORD" },
            { id: "a4", label: "A4 · Messengers: word and revelation" },
            { id: "a5", label: "A5 · Guardians and ministers" },
            { id: "a6", label: "A6 · Worship and rejoicing" },
            { id: "a7", label: "A7 · Angels and Jesus" },
            { id: "a8", label: "A8 · Fallen angels, Satan, and demons" },
            { id: "a9", label: "A9 · Conflict and resistance" },
            { id: "a10", label: "A10 · Angels and the last things" },
        ],
    },
    {
        id: "prayer-worship",
        numeral: "XIII",
        title: "Prayer and Worship",
        description: "Approaching the God who is worthy — asking in faith, Jesus teaching and praying, confession and praise, intercession, gathered worship, and the worship of heaven.",
        keywords: ["prayer", "worship", "intercession", "praise", "thanksgiving", "lament", "lord's prayer", "gathered worship"],
        featured: false,
        status: "preview",
        categories: [
            { id: "w1", label: "W1 · God worthy: holy, glorious, named" },
            { id: "w2", label: "W2 · Approaching God: reverence and truth" },
            { id: "w3", label: "W3 · Asking: prayer, faith, and God's will" },
            { id: "w4", label: "W4 · Jesus teaches and prays" },
            { id: "w5", label: "W5 · Confession, lament, thanksgiving, praise" },
            { id: "w6", label: "W6 · Intercession: praying for others" },
            { id: "w7", label: "W7 · Gathered worship: assembly, word, song" },
            { id: "w8", label: "W8 · Sacrifice and whole-life worship" },
            { id: "w9", label: "W9 · Access: through Christ, in the Spirit" },
            { id: "w10", label: "W10 · Heavenly and final worship" },
        ],
    },
    {
        id: "god",
        numeral: "XIV",
        title: "God and His Attributes",
        description: "The one God, none beside him — eternal and unchanging, Creator and sovereign ruler, all-knowing and wise, everywhere present, holy, just, loving, faithful, and personal.",
        keywords: ["god", "attributes", "theology proper", "aseity", "omnipotence", "omniscience", "omnipresence", "sovereignty", "holiness"],
        featured: false,
        status: "preview",
        categories: [
            { id: "g1", label: "G1 · One God, none beside him" },
            { id: "g2", label: "G2 · Eternal and unchanging" },
            { id: "g3", label: "G3 · Creator and sovereign ruler" },
            { id: "g4", label: "G4 · All-knowing and wise" },
            { id: "g5", label: "G5 · Everywhere present, not contained" },
            { id: "g6", label: "G6 · Holy and glorious" },
            { id: "g7", label: "G7 · Righteous and just judge" },
            { id: "g8", label: "G8 · Loving, merciful, gracious" },
            { id: "g9", label: "G9 · Faithful, truthful, and good" },
            { id: "g10", label: "G10 · God personal: speaks, wills, relents" },
        ],
    },
];

export function searchDoctrines(query) {
    const needle = query.trim().toLowerCase();
    if (!needle) return DOCTRINES;
    return DOCTRINES.filter((doctrine) =>
        [doctrine.title, doctrine.description, ...doctrine.keywords]
            .join(" ")
            .toLowerCase()
            .includes(needle),
    );
}

// Doctrines with a study workspace (preview or published), in
// registry order. Single source for the build pipeline, routes, and
// homepage availability.
export const STUDY_DOCTRINE_IDS = DOCTRINES
    .filter((doctrine) => doctrine.status === "preview" || doctrine.status === "published")
    .map((doctrine) => doctrine.id);

export function getDoctrine(id) {
    return DOCTRINES.find((doctrine) => doctrine.id === id) ?? null;
}
