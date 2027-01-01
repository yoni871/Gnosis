// Directory/search metadata for the doctrine registry
// (src/data/doctrines.js): the brief, neutral category summary and
// search keywords shown/searched on the Trace the Doctrine
// directory page. They make no research claims and name no sources;
// keep them that way until a study is actually published.
//
// This module is imported only by the directory page, so the study
// route does not bundle descriptions/keywords it never renders
// (R7 bundle budget: doctrineStudyCode). Every registry id must
// have an entry here and vice versa — asserted in
// doctrineSearch.test.js. When adding a doctrine, add its entry
// here in registry order.

import { DOCTRINES } from "./doctrines.js";

const SEARCH_METADATA = {
    trinity: {
        description: "One God in three persons — Father, Son, and Holy Spirit.",
        keywords: ["god", "three persons", "father", "son", "holy spirit", "nicene", "council"],
    },
    incarnation: {
        description: "The Son of God taking on human nature in Jesus Christ.",
        keywords: ["jesus", "christ", "human nature", "son of god", "nativity"],
    },
    salvation: {
        description: "How God rescues and restores humanity through Christ.",
        keywords: ["grace", "faith", "redemption", "atonement", "justification", "soteriology"],
    },
    "holy-spirit": {
        description: "The Spirit's person and work in Scripture and the Church.",
        keywords: ["spirit", "pentecost", "gifts", "sanctification"],
    },
    church: {
        description: "The people of God gathered, sent, and sustained through history.",
        keywords: ["congregation", "sacraments", "mission"],
    },
    "the-resurrection": {
        description: "Christ's rising from the dead and the hope it gives believers.",
        keywords: ["easter", "empty tomb", "eternal life", "hope"],
    },
    christology: {
        description: "Who Jesus Christ is and what he did — his person and work.",
        keywords: ["christology", "jesus christ", "person of christ", "two natures"],
    },
    ecclesiology: {
        description: "The people of God — gathered, ordered, fed, and sent through history.",
        keywords: ["ecclesiology", "church", "baptism", "lord's supper", "ministry", "unity"],
    },
    pneumatology: {
        description: "The Holy Spirit — his person, sending, and work in believers and the Church.",
        keywords: ["pneumatology", "holy spirit", "pentecost", "gifts", "filioque", "indwelling"],
    },
    eschatology: {
        description: "The last things — Christ's return, resurrection, judgment, and the new creation.",
        keywords: ["eschatology", "last things", "return of christ", "final judgment", "new heavens and new earth", "millennium"],
    },
    scripture: {
        description: "God's word spoken and written — revelation, inspiration, canon, authority, and use.",
        keywords: ["scripture", "bibliology", "canon", "inspiration", "authority of scripture", "sola scriptura"],
    },
    angels: {
        description: "The heavenly hosts — created messengers and ministers, the angel of the LORD, fallen angels and demons, and angels at the last things.",
        keywords: ["angels", "angelology", "heavenly hosts", "archangel", "michael", "gabriel", "demons", "fallen angels"],
    },
    "prayer-worship": {
        description: "Approaching the God who is worthy — asking in faith, Jesus teaching and praying, confession and praise, intercession, gathered worship, and the worship of heaven.",
        keywords: ["prayer", "worship", "intercession", "praise", "thanksgiving", "lament", "lord's prayer", "gathered worship"],
    },
    god: {
        description: "The one God, none beside him — eternal and unchanging, Creator and sovereign ruler, all-knowing and wise, everywhere present, holy, just, loving, faithful, and personal.",
        keywords: ["god", "attributes", "theology proper", "aseity", "omnipotence", "omniscience", "omnipresence", "sovereignty", "holiness"],
    },
    "imago-dei": {
        description: "Humanity created in the image of God, male and female — fallen yet image-bearing, dignified, renewed into the image of Christ, and destined to bear the heavenly image.",
        keywords: ["imago dei", "image of god", "likeness", "dominion", "dignity", "anthropology", "creation", "renewal"],
    },
    "law-covenants": {
        description: "God's covenants and law together — promise and oath, Sinai command, blessing and curse, royal promise, the prophets' new covenant, Jesus and the apostles, and the new covenant in Christ.",
        keywords: ["law", "covenant", "covenants", "sinai", "torah", "promise", "oath", "new covenant", "commandments"],
    },
    sin: {
        description: "Sin named and traced — rebellion and guilt, the fall, sin spreading to all, the deceitful heart, idolatry and injustice, bondage and death, exposure by law and conscience, Christ bearing sin, and confession, cleansing, and sin's end.",
        keywords: ["sin", "hamartiology", "fall", "rebellion", "guilt", "idolatry", "original sin", "confession"],
    },
    creation: {
        description: "Creation named and traced — God creates all things by his Word and Spirit, heavens and earth ordered, living creatures fruitful, humanity formed and placed, very good with Sabbath, dominion, and care, sustained in providence, cursed and groaning, Christ and creation, and new creation and renewal.",
        keywords: ["creation", "creator", "providence", "sabbath", "dominion", "groaning", "new creation", "heavens and earth"],
    },
    atonement: {
        description: "The saving work of Christ's death named and traced — sacrifice and blood, Passover and exodus, the servant who bears sin, Jesus giving his life, the cross where curse and sin are borne, propitiation, reconciliation and peace, victory over death and powers, redemption, and the once-for-all offering with its fruit and access.",
        keywords: ["atonement", "cross", "sacrifice", "propitiation", "reconciliation", "redemption", "ransom", "christus victor"],
    },
    mission: {
        description: "God's sending and the witness borne to the nations — blessing promised to Abraham for all the families of the earth, Israel set among the nations as a priestly people and a light, the Son sent and sending, the risen Christ commissioning witnesses to all nations, the Spirit empowering that witness from Jerusalem outward, the gospel crossing the Jew-Gentile boundary, the message proclaimed and reasoned, sent ones sustained by sending churches, witness maintained under opposition, and the nations finally gathered in worship.",
        keywords: ["mission", "missio dei", "nations", "witness", "sending", "commission", "gentiles", "proclamation"],
    },
    humanity: {
        description: "The human creature as Scripture presents humanity — formed from the ground and given breath, embodied and whole in body and soul, male and female in household and family, inwardly alive in heart, mind, conscience, and will, working and resting within creaturely limits, living among neighbour, people, and nations, mortal and suffering and returning to dust, fallen under sin and death, met by Christ the true human and last Adam, and finally raised, transformed, and made whole.",
        keywords: ["humanity", "dust and breath", "body and soul", "male and female", "heart", "conscience", "mortality", "last adam"],
    },
    providence: {
        description: "God's ongoing governance of all he has made — ruling and upholding all things, providing seasons and daily bread, ordering times, peoples, and nations, guiding steps within human planning, working through means and agents, overruling evil for good, disciplining, testing, and refining, remaining hidden under lament and delay, preserving and keeping his people, and carrying all things to their end.",
        keywords: ["providence", "god governs", "god rules", "daily bread", "hidden providence", "overrules evil", "preserves his people"],
    },
    kingdom: {
        description: "God's reign as Scripture presents it — the LORD enthroned over the nations, the promised king and everlasting kingdom, the kingdom announced and drawn near in Jesus, its parables of hidden growth, entering and inheriting it, the community living under the reign, its power against Satan and demons, its reach to Israel and the nations, its presence under suffering, delay, and watchfulness, and its consummation in feast and handing over.",
        keywords: ["kingdom", "kingdom of god", "kingdom of heaven", "god reigns", "kingdom announced", "parables of the kingdom", "entering the kingdom"],
    },
    ethics: {
        description: "The conduct of God's people as Scripture presents it — love of God and neighbour as the summary of the law, the heart and character formed for good, truthful speech, wealth held and given, the body and household, justice and mercy toward the vulnerable, forgiveness and peace toward enemies, work and rest, life under authority and conscience, and doing good under suffering in hope of judgment and reward.",
        keywords: ["ethics", "love god love neighbour", "love your neighbour", "christian conduct", "truthful speech", "generosity", "forgiveness and enemies"],
    },
    resurrection: {
        description: "The raising of the dead as Scripture presents it — death, dust, and Sheol with hope and lament beside them, the promised awakening of those who sleep in the dust, Jesus raising the dead and foretelling his own rising, the burial and empty tomb and its witnesses, the appearances of the risen Jesus, Christ raised and vindicated as firstfruits, new life now in union with the risen Christ, the body sown and raised transformed, the resurrection of righteous and wicked unto judgment, and death defeated with hope that endures suffering.",
        keywords: ["resurrection", "raised to life", "empty tomb witnesses", "firstfruits", "body raised", "death defeated"],
    },
    sabbath: {
        description: "The Sabbath and God's rest as Scripture presents them — God resting on the seventh day, blessing it and making it holy, the Sabbath given and commanded to Israel with its differing stated grounds kept unharmonised, rest extended to household, servants, animals, and land with the sabbatical year and jubilee element, the Sabbath as sign of the covenant, holy and sanctifying, a delight, the Sabbath profaned with warning, judgment, and exile beside mercy, Jesus teaching, healing, and claiming lordship in Sabbath controversies, the first day and the Lord's day as narrated and named, apostolic teaching on days, conscience, and shadow, a sabbath rest remaining and God's rest entered by faith, and eternal rest in the new creation, the weary at rest.",
        keywords: ["sabbath", "god's rest", "seventh day", "lord's day", "sabbath rest remains", "eternal rest"],
    },
    "marriage-family": {
        description: "Marriage and family as Scripture presents them — humankind created male and female, blessed and fruitful, leaving, cleaving, and joined in one flesh, husband and wife in love, honour, and household order as passages state it, sexual faithfulness with the marriage bed honoured, children as gift, nurtured and disciplined, parents and generations honoured in the wider household, marriages broken by adultery, divorce, and remarriage stated and disputed, singleness, widowhood, and celibacy honoured beside marriage, God and Christ as bridegroom with his people as bride, and the family of God with the household to come.",
        keywords: ["marriage", "one flesh", "husband and wife", "children and parents", "singleness and widowhood", "bridegroom and bride"],
    },
};

// Registry entries merged with their directory/search metadata, in
// registry order — what the directory page renders.
export const DOCTRINE_DIRECTORY = DOCTRINES.map((doctrine) => ({
    ...doctrine,
    ...SEARCH_METADATA[doctrine.id],
}));

export function searchDoctrines(query) {
    const needle = query.trim().toLowerCase();
    if (!needle) return DOCTRINE_DIRECTORY;
    return DOCTRINE_DIRECTORY.filter((doctrine) =>
        [doctrine.title, doctrine.description, ...doctrine.keywords]
            .join(" ")
            .toLowerCase()
            .includes(needle),
    );
}
