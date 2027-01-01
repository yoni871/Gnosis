import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import { describe, expect, test } from "vitest";

import { buildSitemapXml, chapterUrls, historySitemapPaths } from "./sitemap";
import chapterCounts from "../data/bibleChapters.json";

const SITE_URL = "https://studygnosis.com";

// Biblical History paths for the production sitemap, derived from the
// real generated manifest — the same source the generator script reads.
// `npm test` regenerates the manifest first (see the "test" script), so
// this reflects the shipped published state (all ten Genesis events,
// all four Genesis categories, and all seven Exodus categories published).
function publishedHistoryPaths() {
    const generatedDir = path.join(process.cwd(), "src", "generated", "history");
    const manifest = JSON.parse(readFileSync(path.join(generatedDir, "manifest.json"), "utf8"));
    const books = readdirSync(path.join(generatedDir, "books"))
        .filter((file) => file.endsWith(".json"))
        .map((file) => JSON.parse(readFileSync(path.join(generatedDir, "books", file), "utf8")));
    return historySitemapPaths(manifest, books);
}

const BH_PATHS = ["/biblical-history", "/biblical-history/1-chronicles-ark-brought-to-jerusalem", "/biblical-history/1-chronicles-census-plague-and-the-temple-site", "/biblical-history/1-chronicles-covenant-with-david", "/biblical-history/1-chronicles-davids-final-charge-and-solomons-succession", "/biblical-history/1-chronicles-davids-wars-and-the-kingdom-established", "/biblical-history/1-chronicles-genealogies-from-adam-to-judah", "/biblical-history/1-chronicles-northern-tribes-benjamin-and-the-return", "/biblical-history/1-chronicles-ordering-of-the-temple-service", "/biblical-history/1-chronicles-sauls-death-and-davids-anointing", "/biblical-history/1-chronicles-transjordan-tribes-and-levi", "/biblical-history/1-corinthians-by-the-grace-of-god-i-am-what-i-am", "/biblical-history/1-corinthians-flee-from-idolatry", "/biblical-history/1-corinthians-knowledge-puffeth-up", "/biblical-history/1-corinthians-let-all-things-be-done-decently-and-in-order", "/biblical-history/1-corinthians-now-concerning-spiritual-gifts", "/biblical-history/1-corinthians-now-concerning-the-things-whereof-ye-wrote", "/biblical-history/1-corinthians-perfectly-joined-together", "/biblical-history/1-corinthians-the-collection-for-the-saints", "/biblical-history/1-corinthians-the-wisdom-of-god-in-a-mystery", "/biblical-history/1-corinthians-this-cup-is-the-new-testament", "/biblical-history/1-corinthians-your-body-is-the-temple", "/biblical-history/1-john-abide-in-him", "/biblical-history/1-john-god-is-love", "/biblical-history/1-john-walk-in-the-light", "/biblical-history/1-kings-elijah-at-horeb-and-the-call-of-elisha", "/biblical-history/1-kings-elijah-the-drought-and-carmel", "/biblical-history/1-kings-naboths-vineyard", "/biblical-history/1-kings-ramoth-gilead-and-the-death-of-ahab", "/biblical-history/1-kings-solomons-glory-and-fall", "/biblical-history/1-kings-solomons-succession-and-the-securing-of-the-throne", "/biblical-history/1-kings-solomons-wisdom-and-the-ordering-of-the-kingdom", "/biblical-history/1-kings-the-kingdom-divided", "/biblical-history/1-kings-the-succession-of-kings-in-judah-and-israel", "/biblical-history/1-kings-the-syrian-wars", "/biblical-history/1-kings-the-temple-built-and-dedicated", "/biblical-history/1-peter-a-lively-hope", "/biblical-history/1-peter-ready-always-to-give-an-answer", "/biblical-history/1-peter-the-end-of-all-things-is-at-hand", "/biblical-history/1-samuel-birth-and-rise-of-samuel", "/biblical-history/1-samuel-capture-and-return-of-the-ark", "/biblical-history/1-samuel-david-among-the-philistines-ziklag-and-the-muster", "/biblical-history/1-samuel-david-dismissed-and-ziklag-recovered", "/biblical-history/1-samuel-davids-anointing-and-rise", "/biblical-history/1-samuel-israel-demands-a-king", "/biblical-history/1-samuel-saul-becomes-israels-first-king", "/biblical-history/1-samuel-saul-consults-the-medium-at-en-dor", "/biblical-history/1-samuel-sauls-persecution-of-david", "/biblical-history/1-samuel-sauls-rejection-as-king", "/biblical-history/1-samuel-the-battle-of-mount-gilboa-and-sauls-death", "/biblical-history/1-thessalonians-abound-more-and-more", "/biblical-history/1-thessalonians-so-shall-we-ever-be-with-the-lord", "/biblical-history/1-thessalonians-ye-were-ensamples", "/biblical-history/1-timothy-exercise-thyself-rather-unto-godliness", "/biblical-history/1-timothy-fight-the-good-fight-of-faith", "/biblical-history/1-timothy-teach-no-other-doctrine", "/biblical-history/2-chronicles-abijahs-war-and-asas-reign", "/biblical-history/2-chronicles-ahaz-and-the-near-destruction-of-judah", "/biblical-history/2-chronicles-amaziah-uzziah-and-jotham", "/biblical-history/2-chronicles-hezekiahs-reform-and-the-assyrian-crisis", "/biblical-history/2-chronicles-jehoram-ahaziah-and-athaliah", "/biblical-history/2-chronicles-jehoshaphat-and-the-battle-that-was-gods", "/biblical-history/2-chronicles-joash-and-the-repair-of-the-temple", "/biblical-history/2-chronicles-josiahs-reform-and-the-fall-of-jerusalem", "/biblical-history/2-chronicles-manassehs-repentance-and-amon", "/biblical-history/2-chronicles-solomons-glory-and-the-queen-of-sheba", "/biblical-history/2-chronicles-solomons-wisdom-and-the-building-of-the-temple", "/biblical-history/2-chronicles-the-kingdom-divided-rehoboam-and-shishak", "/biblical-history/2-corinthians-are-they-ministers-of-christ-i-am-more", "/biblical-history/2-corinthians-god-loveth-a-cheerful-giver", "/biblical-history/2-corinthians-godly-sorrow-worketh-repentance", "/biblical-history/2-corinthians-my-grace-is-sufficient-for-thee", "/biblical-history/2-corinthians-the-god-of-all-comfort", "/biblical-history/2-corinthians-we-are-ambassadors-for-christ", "/biblical-history/2-john-whom-i-love-in-the-truth", "/biblical-history/2-kings-athaliah-and-joash", "/biblical-history/2-kings-elijahs-departure-and-elishas-succession", "/biblical-history/2-kings-hezekiah-and-the-sennacherib-invasion", "/biblical-history/2-kings-jehus-revolution", "/biblical-history/2-kings-josiahs-reform-and-the-found-book", "/biblical-history/2-kings-manasseh-and-the-sentence-on-judah", "/biblical-history/2-kings-moab-war-miracles-and-naaman", "/biblical-history/2-kings-syrian-wars-and-siege-of-samaria", "/biblical-history/2-kings-the-fall-of-israel", "/biblical-history/2-kings-the-fall-of-jerusalem", "/biblical-history/2-kings-the-two-kingdoms-parallel-declines", "/biblical-history/2-peter-a-more-sure-word-of-prophecy", "/biblical-history/2-peter-the-day-of-the-lord-will-come-as-a-thief", "/biblical-history/2-samuel-absaloms-revolt-and-davids-flight", "/biblical-history/2-samuel-ammonite-war-and-the-fall-of-david", "/biblical-history/2-samuel-amnon-tamar-and-absaloms-revenge-and-return", "/biblical-history/2-samuel-death-of-saul-and-civil-war-for-the-throne", "/biblical-history/2-samuel-jerusalem-taken-and-the-ark-brought-up", "/biblical-history/2-samuel-the-battle-in-the-wood-of-ephraim-absaloms-death-and-davids-return", "/biblical-history/2-samuel-the-davidic-covenant-and-the-consolidation-of-the-kingdom", "/biblical-history/2-samuel-the-famine-the-gibeonites-and-the-giants", "/biblical-history/2-samuel-the-song-the-last-words-and-the-census-and-the-plague", "/biblical-history/2-thessalonians-be-not-weary-in-well-doing", "/biblical-history/2-thessalonians-we-are-bound-to-thank-god", "/biblical-history/2-timothy-i-have-fought-a-good-fight", "/biblical-history/2-timothy-rightly-dividing-the-word-of-truth", "/biblical-history/2-timothy-stir-up-the-gift-of-god", "/biblical-history/3-john-fellowhelpers-to-the-truth", "/biblical-history/acts-almost-thou-persuadest-me-to-be-a-christian", "/biblical-history/acts-be-of-good-cheer-paul", "/biblical-history/acts-come-over-into-macedonia-and-help-us", "/biblical-history/acts-god-is-no-respecter-of-persons", "/biblical-history/acts-i-have-much-people-in-this-city", "/biblical-history/acts-lord-lay-not-this-sin-to-their-charge", "/biblical-history/acts-no-greater-burden-than-these-necessary-things", "/biblical-history/acts-no-man-forbidding-him", "/biblical-history/acts-saul-saul-why-persecutest-thou-me", "/biblical-history/acts-separate-me-barnabas-and-saul", "/biblical-history/acts-silver-and-gold-have-i-none", "/biblical-history/acts-take-heed-therefore-unto-yourselves", "/biblical-history/acts-we-ought-to-obey-god-rather-than-men", "/biblical-history/acts-ye-shall-receive-power", "/biblical-history/amos-for-three-transgressions-and-for-four", "/biblical-history/amos-let-judgment-run-down-as-waters", "/biblical-history/amos-the-plumbline-and-the-tabernacle-of-david", "/biblical-history/amos-you-only-have-i-known", "/biblical-history/colossians-all-things-were-created-by-him", "/biblical-history/colossians-rooted-and-built-up-in-him", "/biblical-history/colossians-whatsoever-ye-do-do-it-heartily", "/biblical-history/daniel-the-captives-and-the-kings-dream", "/biblical-history/daniel-the-four-beasts-and-the-ram-and-goat", "/biblical-history/daniel-the-furnace-and-the-tree", "/biblical-history/daniel-the-kings-of-the-north-and-south-and-the-resurrection", "/biblical-history/daniel-the-seventy-weeks-and-the-man-clothed-in-linen", "/biblical-history/daniel-the-writing-on-the-wall-and-the-lions-den", "/biblical-history/deuteronomy-blessing-death-moses", "/biblical-history/deuteronomy-blessings-curses-covenant", "/biblical-history/deuteronomy-covenant-greatest-commandment", "/biblical-history/deuteronomy-joshua-song-moses", "/biblical-history/deuteronomy-justice-kingship-leadership", "/biblical-history/deuteronomy-laws-israelite-society", "/biblical-history/deuteronomy-remembering-god-promised-land", "/biblical-history/deuteronomy-renewal-covenant", "/biblical-history/deuteronomy-wilderness-journey", "/biblical-history/deuteronomy-worship-life-land", "/biblical-history/ecclesiastes-a-good-name-and-wisdoms-limits", "/biblical-history/ecclesiastes-a-time-for-every-purpose", "/biblical-history/ecclesiastes-one-event-to-all", "/biblical-history/ecclesiastes-the-preacher-and-the-royal-experiment", "/biblical-history/ecclesiastes-worship-vows-and-wealth", "/biblical-history/ecclesiastes-youth-age-and-the-epilogue", "/biblical-history/ephesians-be-ye-followers-of-god", "/biblical-history/ephesians-by-grace-are-ye-saved", "/biblical-history/ephesians-one-lord-one-faith-one-baptism", "/biblical-history/ephesians-put-on-the-whole-armour-of-god", "/biblical-history/esther-esther-chosen-queen", "/biblical-history/esther-esther-resolves-to-go-to-the-king", "/biblical-history/esther-haman-exposed-and-hanged", "/biblical-history/esther-hamans-decree-against-the-jews", "/biblical-history/esther-mordecai-honoured", "/biblical-history/esther-mordecais-greatness", "/biblical-history/esther-the-counter-decree", "/biblical-history/esther-the-first-banquet-and-the-gallows", "/biblical-history/esther-the-jews-defend-themselves-and-purim-is-instituted", "/biblical-history/esther-vashti-deposed", "/biblical-history/building-the-tabernacle", "/biblical-history/covenant-and-gods-law", "/biblical-history/israel-in-the-wilderness", "/biblical-history/oppression-and-moses-early-life", "/biblical-history/passover-and-the-exodus", "/biblical-history/pharaoh-and-the-ten-plagues", "/biblical-history/tabernacle-and-israels-rebellion", "/biblical-history/ezekiel-a-new-heart-and-the-dry-bones", "/biblical-history/ezekiel-against-egypt-and-pharaoh", "/biblical-history/ezekiel-false-prophets-and-the-useless-vine", "/biblical-history/ezekiel-gog-of-the-land-of-magog", "/biblical-history/ezekiel-signs-against-a-besieged-city", "/biblical-history/ezekiel-the-foundling-wife-and-the-two-eagles", "/biblical-history/ezekiel-the-glory-by-the-river-chebar", "/biblical-history/ezekiel-the-glory-departs-the-temple", "/biblical-history/ezekiel-the-nations-east-and-west-ammon-to-tyre", "/biblical-history/ezekiel-the-ordinances-and-the-healing-river", "/biblical-history/ezekiel-the-soul-that-sins-and-the-history-reviewed", "/biblical-history/ezekiel-the-sword-and-the-bloody-city", "/biblical-history/ezekiel-the-temple-measured-and-the-glory-returns", "/biblical-history/ezekiel-the-watchman-and-the-shepherds", "/biblical-history/ezekiel-two-sisters-and-the-boiling-pot", "/biblical-history/ezra-cyruss-decree-and-the-return-of-the-temple-vessels", "/biblical-history/ezra-ezras-caravan-from-babylon", "/biblical-history/ezra-ezras-commission-under-artaxerxes", "/biblical-history/ezra-opposition-and-persian-royal-correspondence", "/biblical-history/ezra-the-altar-the-feast-and-the-temple-foundation", "/biblical-history/ezra-the-marriage-crisis-and-covenant-response", "/biblical-history/ezra-the-returnees-and-the-rebuilding-community", "/biblical-history/ezra-the-temple-restored-under-darius", "/biblical-history/galatians-i-am-crucified-with-christ", "/biblical-history/galatians-i-travail-in-birth-again", "/biblical-history/galatians-o-foolish-galatians", "/biblical-history/galatians-walk-in-the-spirit", "/biblical-history/abraham-and-sarah", "/biblical-history/adam-and-eve", "/biblical-history/cain-and-abel", "/biblical-history/cains-descendants", "/biblical-history/creation", "/biblical-history/great-flood", "/biblical-history/humanitys-corruption", "/biblical-history/isaac-jacob-and-esau", "/biblical-history/joseph-and-israel-in-egypt", "/biblical-history/nations-and-babel", "/biblical-history/noah-and-his-sons", "/biblical-history/noah-ark", "/biblical-history/noahs-sacrifice-and-covenant", "/biblical-history/seth-early-generations", "/biblical-history/habakkuk-although-the-fig-tree-shall-not-blossom", "/biblical-history/habakkuk-o-lord-how-long-shall-i-cry", "/biblical-history/habakkuk-the-just-shall-live-by-his-faith", "/biblical-history/haggai-consider-your-ways", "/biblical-history/haggai-the-glory-of-this-latter-house", "/biblical-history/hebrews-a-kingdom-which-cannot-be-moved", "/biblical-history/hebrews-an-anchor-of-the-soul", "/biblical-history/hebrews-consider-the-apostle-and-high-priest", "/biblical-history/hebrews-faith-is-the-substance", "/biblical-history/hebrews-he-ever-liveth-to-make-intercession", "/biblical-history/hebrews-into-heaven-itself", "/biblical-history/hebrews-jesus-christ-the-same-yesterday-and-to-day-and-for-ever", "/biblical-history/hebrews-the-brightness-of-his-glory", "/biblical-history/hosea-a-marriage-and-three-named-children", "/biblical-history/hosea-feasts-ceased-and-the-calf-broken", "/biblical-history/hosea-no-knowledge-of-god-in-the-land", "/biblical-history/hosea-ransom-from-death-and-healing-for-backsliding", "/biblical-history/hosea-return-at-dawn-and-the-sown-wind", "/biblical-history/hosea-the-loved-son-and-jacobs-striving", "/biblical-history/isaiah-burdens-against-the-nations-babylon-to-cush", "/biblical-history/isaiah-burdens-against-the-nations-egypt-to-tyre", "/biblical-history/isaiah-comfort-ye-the-way-in-the-wilderness", "/biblical-history/isaiah-cyrus-and-the-fall-of-babylons-gods", "/biblical-history/isaiah-hezekiah-and-sennacherib-the-narrative-hinge", "/biblical-history/isaiah-holy-holy-holy-the-call-immanuel-and-the-remnant", "/biblical-history/isaiah-judgment-on-the-earth-and-the-feast-on-the-mountain", "/biblical-history/isaiah-rebellious-children-and-the-vineyard", "/biblical-history/isaiah-the-destroyer-edom-and-the-blossoming-desert", "/biblical-history/isaiah-the-house-of-prayer-and-the-new-heavens", "/biblical-history/isaiah-the-servant-and-the-free-invitation", "/biblical-history/isaiah-woes-and-the-cornerstone", "/biblical-history/james-count-it-all-joy", "/biblical-history/james-draw-nigh-to-god", "/biblical-history/james-faith-without-works-is-dead", "/biblical-history/jeremiah-a-lion-from-the-north", "/biblical-history/jeremiah-babylon-fallen-and-the-appendix", "/biblical-history/jeremiah-oracles-against-the-nations-egypt-to-elam", "/biblical-history/jeremiah-shepherds-figs-and-the-cup", "/biblical-history/jeremiah-the-book-of-consolation-and-the-new-covenant", "/biblical-history/jeremiah-the-broken-covenant-and-the-confessions", "/biblical-history/jeremiah-the-call-and-the-forsaken-fountain", "/biblical-history/jeremiah-the-fall-gedaliah-and-the-flight-to-egypt", "/biblical-history/jeremiah-the-potters-house-and-the-broken-bottle", "/biblical-history/jeremiah-the-scroll-the-cistern-and-the-burning-city", "/biblical-history/jeremiah-the-temple-sermon-and-the-lying-pen", "/biblical-history/jeremiah-the-yoke-and-the-letter-to-the-exiles", "/biblical-history/elihu-speaks", "/biblical-history/god-speaks-from-the-whirlwind", "/biblical-history/job-curses-his-day", "/biblical-history/job-restored", "/biblical-history/job-tested", "/biblical-history/jobs-final-oath", "/biblical-history/jobs-parable-and-the-wisdom-poem", "/biblical-history/the-first-debate", "/biblical-history/the-second-debate", "/biblical-history/the-third-debate", "/biblical-history/joel-rend-your-heart-and-the-spirit-poured-out", "/biblical-history/joel-the-locusts-and-the-lament", "/biblical-history/joel-the-valley-of-decision", "/biblical-history/john-before-abraham-was-i-am", "/biblical-history/john-except-a-corn-of-wheat-fall", "/biblical-history/john-i-am-the-bread-of-life", "/biblical-history/john-i-am-the-good-shepherd", "/biblical-history/john-i-am-the-resurrection-and-the-life", "/biblical-history/john-i-am-the-way-the-truth-and-the-life", "/biblical-history/john-in-the-beginning-was-the-word", "/biblical-history/john-it-is-expedient-for-you-that-i-go-away", "/biblical-history/john-it-is-finished", "/biblical-history/john-peace-be-unto-you", "/biblical-history/john-wilt-thou-be-made-whole", "/biblical-history/john-ye-must-be-born-again", "/biblical-history/jonah-arise-go-to-nineveh", "/biblical-history/jonah-doest-thou-well-to-be-angry", "/biblical-history/jonah-salvation-is-of-the-lord", "/biblical-history/joshua-achan-ai-and-covenant-renewal", "/biblical-history/joshua-cities-of-refuge-and-levitical-cities", "/biblical-history/joshua-commission-and-rahab", "/biblical-history/joshua-crossing-the-jordan", "/biblical-history/joshua-dividing-the-promised-land", "/biblical-history/joshua-eastern-tribes-and-the-altar", "/biblical-history/joshua-fall-of-jericho", "/biblical-history/joshua-farewell-and-covenant-at-shechem", "/biblical-history/joshua-gibeonite-deception", "/biblical-history/joshua-northern-campaign-and-defeated-kings", "/biblical-history/joshua-remaining-tribal-allotments", "/biblical-history/joshua-southern-campaign", "/biblical-history/jude-earnestly-contend-for-the-faith", "/biblical-history/judges-abimelech-s-violent-rule", "/biblical-history/judges-civil-war-and-the-near-destruction-of-benjamin", "/biblical-history/judges-deborah-barak-and-jael", "/biblical-history/judges-gideon-and-the-midianites", "/biblical-history/judges-israels-disobedience-and-the-cycle-of-judges", "/biblical-history/judges-israels-incomplete-conquest", "/biblical-history/judges-jephthah-and-the-ammonites", "/biblical-history/judges-micah-s-idolatry-and-the-migration-of-dan", "/biblical-history/judges-othniel-ehud-and-shamgar", "/biblical-history/judges-samson-and-the-philistines", "/biblical-history/judges-the-levite-and-the-crime-at-gibeah", "/biblical-history/judges-tola-jair-and-israel-s-renewed-oppression", "/biblical-history/lamentations-affliction-and-great-faithfulness", "/biblical-history/lamentations-remember-o-lord", "/biblical-history/lamentations-the-day-of-his-anger", "/biblical-history/lamentations-the-gold-grown-dim", "/biblical-history/lamentations-the-widowed-city", "/biblical-history/leviticus-day-of-atonement", "/biblical-history/leviticus-festivals-worship", "/biblical-history/leviticus-holiness-code", "/biblical-history/leviticus-jubilee-covenant", "/biblical-history/leviticus-priesthood-consecration", "/biblical-history/leviticus-purity-restoration", "/biblical-history/leviticus-sacrificial-system", "/biblical-history/luke-ask-and-it-shall-be-given-you", "/biblical-history/luke-blessed-be-ye-poor", "/biblical-history/luke-did-not-our-heart-burn-within-us", "/biblical-history/luke-father-into-thy-hands", "/biblical-history/luke-fear-not-little-flock", "/biblical-history/luke-glory-to-god-in-the-highest", "/biblical-history/luke-go-and-do-thou-likewise", "/biblical-history/luke-god-be-merciful-to-me-a-sinner", "/biblical-history/luke-look-up-and-lift-up-your-heads", "/biblical-history/luke-my-soul-doth-magnify-the-lord", "/biblical-history/luke-strive-to-enter-in", "/biblical-history/luke-the-spirit-of-the-lord-is-upon-me", "/biblical-history/luke-this-day-is-salvation-come", "/biblical-history/luke-this-do-in-remembrance-of-me", "/biblical-history/luke-this-is-my-beloved-son", "/biblical-history/luke-this-thy-brother-was-dead", "/biblical-history/luke-thy-faith-hath-saved-thee", "/biblical-history/luke-where-is-your-faith", "/biblical-history/malachi-have-we-not-all-one-father", "/biblical-history/malachi-i-have-loved-you-saith-the-lord", "/biblical-history/malachi-will-a-man-rob-god", "/biblical-history/mark-be-not-affrighted", "/biblical-history/mark-come-ye-yourselves-apart", "/biblical-history/mark-ephphatha", "/biblical-history/mark-he-that-hath-ears-to-hear", "/biblical-history/mark-heaven-and-earth-shall-pass-away", "/biblical-history/mark-the-beginning-of-the-gospel", "/biblical-history/mark-the-son-of-man-came-to-minister", "/biblical-history/mark-thou-art-the-christ", "/biblical-history/mark-watch-and-pray", "/biblical-history/mark-who-can-forgive-sins", "/biblical-history/matthew-blessed-are-the-poor-in-spirit", "/biblical-history/matthew-come-unto-me", "/biblical-history/matthew-fishers-of-men", "/biblical-history/matthew-five-loaves-and-two-fishes", "/biblical-history/matthew-he-is-risen", "/biblical-history/matthew-hosanna-to-the-son-of-david", "/biblical-history/matthew-not-as-i-will", "/biblical-history/matthew-seek-ye-first", "/biblical-history/matthew-the-book-of-the-generation", "/biblical-history/matthew-the-first-shall-be-last", "/biblical-history/matthew-the-kingdom-of-heaven-is-like", "/biblical-history/matthew-the-least-of-these", "/biblical-history/matthew-the-son-of-man-is-lord", "/biblical-history/matthew-thy-faith-hath-made-thee-whole", "/biblical-history/matthew-upon-this-rock", "/biblical-history/matthew-woe-unto-you", "/biblical-history/micah-but-thou-bethlehem-ephratah", "/biblical-history/micah-hear-i-pray-you-o-heads-of-jacob", "/biblical-history/micah-the-lord-is-come-forth-out-of-his-place", "/biblical-history/micah-who-is-a-god-like-unto-thee", "/biblical-history/nahum-art-thou-better-than-populous-no", "/biblical-history/nahum-the-burden-of-nineveh", "/biblical-history/nahum-where-is-the-dwelling-of-the-lions", "/biblical-history/nehemiah-confession-and-the-covenant", "/biblical-history/nehemiah-ezra-reads-the-law", "/biblical-history/nehemiah-nehemiahs-prayer-and-the-kings-commission", "/biblical-history/nehemiah-nehemiahs-second-term-and-final-reforms", "/biblical-history/nehemiah-opposition-to-the-rebuilding", "/biblical-history/nehemiah-plots-against-nehemiah-and-the-wall-completed", "/biblical-history/nehemiah-repopulating-jerusalem-and-dedicating-the-wall", "/biblical-history/nehemiah-the-census-of-the-returnees", "/biblical-history/nehemiah-the-night-survey-and-the-builders-of-the-wall", "/biblical-history/nehemiah-the-outcry-of-the-poor", "/biblical-history/numbers-balaam-and-moab", "/biblical-history/numbers-departure-and-wilderness-complaints", "/biblical-history/numbers-final-wilderness-journey", "/biblical-history/numbers-holiness-and-preparation", "/biblical-history/numbers-israel-organized-at-sinai", "/biblical-history/numbers-korah-and-priesthood", "/biblical-history/numbers-new-generation-and-joshua", "/biblical-history/numbers-preparing-to-inherit", "/biblical-history/numbers-twelve-spies-and-rebellion", "/biblical-history/obadiah-edom-brought-down-and-zion-delivered", "/biblical-history/philemon-receive-him-as-myself", "/biblical-history/philippians-rejoice-in-the-lord-alway", "/biblical-history/philippians-that-i-may-win-christ", "/biblical-history/philippians-to-live-is-christ", "/biblical-history/proverbs-lemuel-and-the-virtuous-woman", "/biblical-history/proverbs-the-hezekiah-collection", "/biblical-history/proverbs-the-king-and-the-heart", "/biblical-history/proverbs-the-prologue-wisdom-calls", "/biblical-history/proverbs-the-righteous-and-the-wicked", "/biblical-history/proverbs-the-words-of-agur", "/biblical-history/proverbs-words-of-the-wise", "/biblical-history/psalms-asaph-and-the-crisis", "/biblical-history/psalms-davidic-prayers-and-deliverance", "/biblical-history/psalms-davids-laments-and-the-kingdom-psalm", "/biblical-history/psalms-exile-remembered-and-final-praise", "/biblical-history/psalms-moses-yahweh-reigns-and-the-history-psalms", "/biblical-history/psalms-penitence-and-trust", "/biblical-history/psalms-songs-of-ascents", "/biblical-history/psalms-the-return-and-the-egyptian-hallel", "/biblical-history/psalms-the-torah-acrostic", "/biblical-history/psalms-the-two-ways-and-the-anointed-king", "/biblical-history/psalms-torah-creation-and-the-king", "/biblical-history/psalms-worship-judgment-and-repentance", "/biblical-history/revelation-behold-i-make-all-things-new", "/biblical-history/revelation-behold-i-stand-at-the-door", "/biblical-history/revelation-come-out-of-her-my-people", "/biblical-history/revelation-great-and-marvellous-are-thy-works", "/biblical-history/revelation-here-is-the-patience-of-the-saints", "/biblical-history/revelation-i-am-alpha-and-omega", "/biblical-history/revelation-king-of-kings-and-lord-of-lords", "/biblical-history/revelation-the-bottomless-pit", "/biblical-history/revelation-they-overcame-him-by-the-blood-of-the-lamb", "/biblical-history/revelation-white-robes", "/biblical-history/revelation-worthy-is-the-lamb", "/biblical-history/romans-abraham-believed-god", "/biblical-history/romans-be-not-conformed-to-this-world", "/biblical-history/romans-hath-god-cast-away-his-people", "/biblical-history/romans-i-commend-unto-you-phebe", "/biblical-history/romans-more-than-conquerors", "/biblical-history/romans-not-ashamed-of-the-gospel", "/biblical-history/romans-sin-shall-not-have-dominion", "/biblical-history/romans-vessels-of-mercy", "/biblical-history/romans-what-advantage-then-hath-the-jew", "/biblical-history/ruth-gleans-in-the-field-of-boaz", "/biblical-history/ruth-naomi-and-ruth-return-to-bethlehem", "/biblical-history/ruth-the-generations-of-perez", "/biblical-history/ruth-the-threshing-floor-and-the-gate", "/biblical-history/song-of-solomon-beautiful-as-tirzah-praise-dance-and-the-vineyards", "/biblical-history/song-of-solomon-longing-and-the-vineyard", "/biblical-history/song-of-solomon-love-strong-as-death", "/biblical-history/song-of-solomon-the-beloved-comes-spring-and-the-night-search", "/biblical-history/song-of-solomon-the-procession-and-the-enclosed-garden", "/biblical-history/song-of-solomon-the-second-night-search", "/biblical-history/titus-careful-to-maintain-good-works", "/biblical-history/titus-set-in-order-the-things-that-are-wanting", "/biblical-history/zechariah-a-brand-plucked-out-of-the-fire", "/biblical-history/zechariah-a-fountain-opened", "/biblical-history/zechariah-execute-true-judgment", "/biblical-history/zechariah-holiness-unto-the-lord", "/biblical-history/zechariah-prisoners-of-hope", "/biblical-history/zechariah-the-flying-roll", "/biblical-history/zechariah-turn-ye-unto-me", "/biblical-history/zephaniah-seek-righteousness-seek-meekness", "/biblical-history/zephaniah-sing-o-daughter-of-zion", "/biblical-history/zephaniah-the-great-day-of-the-lord-is-near"];

test("every published legacy History URL has one permanent, loop-free redirect", () => {
    const generatedDir = path.join(process.cwd(), "src", "generated", "history");
    const config = JSON.parse(readFileSync(path.join(process.cwd(), "vercel.json"), "utf8"));
    const redirects = new Map(config.redirects.map((redirect) => [redirect.source, redirect]));
    expect(redirects.size).toBe(config.redirects.length);
    for (const file of readdirSync(path.join(generatedDir, "books")).filter((name) => name.endsWith(".json"))) {
        const book = JSON.parse(readFileSync(path.join(generatedDir, "books", file), "utf8"));
        const entries = [...book.entries].sort((a, b) => a.narrativeOrder - b.narrativeOrder);
        if (entries.length === 0) continue;
        const firstSlug = (entries[0].eventId ?? entries[0].categoryId).replace(/^(event|category)-/, "");
        expect(redirects.get(`/biblical-history/${book.id}`)).toMatchObject({ destination: `/biblical-history/${firstSlug}`, permanent: true });
        for (const entry of entries) {
            const slug = (entry.eventId ?? entry.categoryId).replace(/^(event|category)-/, "");
            const redirect = redirects.get(`/biblical-history/${book.id}/${slug}`);
            expect(redirect).toMatchObject({ destination: `/biblical-history/${slug}`, permanent: true });
            expect(redirects.has(redirect.destination)).toBe(false);
        }
    }
});

describe("chapterUrls", () => {
    test("lists every chapter in book order, ascending", () => {
        const urls = chapterUrls(SITE_URL, { Genesis: 2, Exodus: 1 });
        expect(urls).toEqual([
            "https://studygnosis.com/bible/Genesis/1",
            "https://studygnosis.com/bible/Genesis/2",
            "https://studygnosis.com/bible/Exodus/1",
        ]);
    });

    test("percent-encodes book names with spaces", () => {
        expect(chapterUrls(SITE_URL, { "1 Samuel": 1 })).toEqual([
            "https://studygnosis.com/bible/1%20Samuel/1",
        ]);
    });
});

describe("buildSitemapXml", () => {
    test("emits valid sitemap XML with only the given URLs", () => {
        const xml = buildSitemapXml(SITE_URL, { Jude: 1 }, []);
        expect(xml).toContain(
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        );
        expect(xml).toContain(
            "<loc>https://studygnosis.com/bible/Jude/1</loc>",
        );
        expect(xml).not.toContain("lastmod");
        expect(xml).not.toContain("changefreq");
        expect(xml).not.toContain("priority");
    });

    test("appends extra static public paths after the chapters", () => {
        const xml = buildSitemapXml(SITE_URL, { Jude: 1 }, ["/"]);
        expect(xml.indexOf("/bible/Jude/1")).toBeLessThan(
            xml.indexOf("<loc>https://studygnosis.com/</loc>"),
        );
    });
});

describe("historySitemapPaths", () => {
    const manifest = { books: ["genesis"], events: ["event-creation"], categories: [], sources: [], topics: [] };
    const books = [{ id: "genesis", entries: [{ kind: "event", eventId: "event-creation", narrativeOrder: 1 }] }];

    test("rejects a published event and category with the same flat slug", () => {
        expect(() => historySitemapPaths(
            { books: ["genesis"], events: ["event-creation"], categories: ["category-creation"] },
            [{ id: "genesis", entries: [
                { kind: "event", eventId: "event-creation" },
                { kind: "category", categoryId: "category-creation" },
            ] }],
        )).toThrow(/slug collision: creation/);
    });

    test("lists the homepage and a published book's published event and book landing URLs", () => {
        expect(historySitemapPaths(manifest, books)).toEqual([
            "/biblical-history",
            "/biblical-history/creation",
        ]);
    });

    test("omits a book with no published content and an event in no generated book", () => {
        const otherBooks = [
            { id: "genesis", entries: [{ kind: "event", eventId: "event-creation", narrativeOrder: 1 }] },
            { id: "exodus", entries: [{ kind: "event", eventId: "event-exodus", narrativeOrder: 1 }] },
        ];
        // Exodus is not in the published manifest, and event-exodus is
        // not in it either — neither gets a URL, even though a book
        // record for it exists.
        expect(historySitemapPaths(manifest, otherBooks)).toEqual([
            "/biblical-history",
            "/biblical-history/creation",
        ]);
    });

    test("omits an event id that is not in the published manifest", () => {
        const booksWithDraft = [
            {
                id: "genesis",
                entries: [
                    { kind: "event", eventId: "event-creation", narrativeOrder: 1 },
                    { kind: "event", eventId: "event-flood", narrativeOrder: 2 },
                ],
            },
        ];
        // event-flood is listed in the book record but is not a
        // published event in the manifest — it must not get a URL.
        expect(historySitemapPaths(manifest, booksWithDraft)).toEqual([
            "/biblical-history",
            "/biblical-history/creation",
        ]);
    });

    test("returns no Biblical History paths when nothing is published", () => {
        expect(historySitemapPaths({ books: [], events: [], categories: [], sources: [], topics: [] }, [])).toEqual([]);
        expect(historySitemapPaths(null, null)).toEqual([]);
    });

    test("orders multiple books and their events deterministically", () => {
        const multi = {
            books: ["psalms", "genesis"],
            events: ["event-creation", "event-psalm-23"],
            categories: [],
            sources: [],
            topics: [],
        };
        const multiBooks = [
            { id: "psalms", entries: [{ kind: "event", eventId: "event-psalm-23", narrativeOrder: 1 }] },
            { id: "genesis", entries: [{ kind: "event", eventId: "event-creation", narrativeOrder: 1 }] },
        ];
        expect(historySitemapPaths(multi, multiBooks)).toEqual([
            "/biblical-history",
            "/biblical-history/creation",
            "/biblical-history/psalm-23",
        ]);
    });

    test("lists a published category URL for a published fixture category", () => {
        const withCategory = {
            books: ["genesis"],
            events: ["event-creation"],
            categories: ["category-patriarchs"],
            sources: [],
            topics: [],
        };
        const booksWithCategory = [
            {
                id: "genesis",
                entries: [
                    { kind: "event", eventId: "event-creation", narrativeOrder: 1 },
                    { kind: "category", categoryId: "category-patriarchs", narrativeOrder: 2 },
                ],
            },
        ];
        expect(historySitemapPaths(withCategory, booksWithCategory)).toEqual([
            "/biblical-history",
            "/biblical-history/creation",
            "/biblical-history/patriarchs",
        ]);
    });

    test("omits a category id that is not in the published manifest", () => {
        const withDraftCategory = {
            books: ["genesis"],
            events: ["event-creation"],
            categories: [],
            sources: [],
            topics: [],
        };
        const booksWithDraftCategory = [
            {
                id: "genesis",
                entries: [
                    { kind: "event", eventId: "event-creation", narrativeOrder: 1 },
                    { kind: "category", categoryId: "category-patriarchs", narrativeOrder: 2 },
                ],
            },
        ];
        // category-patriarchs is listed in the book record but is not
        // a published category in the manifest — it must not get a URL.
        expect(historySitemapPaths(withDraftCategory, booksWithDraftCategory)).toEqual([
            "/biblical-history",
            "/biblical-history/creation",
        ]);
    });

    test("omits a category listed in the manifest but in no generated book", () => {
        const orphanCategory = {
            books: ["genesis"],
            events: ["event-creation"],
            categories: ["category-patriarchs"],
            sources: [],
            topics: [],
        };
        // The manifest lists the category, but no generated book
        // carries an entry for it — no URL.
        expect(historySitemapPaths(orphanCategory, books)).toEqual([
            "/biblical-history",
            "/biblical-history/creation",
        ]);
    });

    test("sorts mixed event and category slugs deterministically within a book", () => {
        const mixed = {
            books: ["genesis"],
            events: ["event-zebra"],
            categories: ["category-alpha"],
            sources: [],
            topics: [],
        };
        const mixedBooks = [
            {
                id: "genesis",
                entries: [
                    { kind: "event", eventId: "event-zebra", narrativeOrder: 1 },
                    { kind: "category", categoryId: "category-alpha", narrativeOrder: 2 },
                ],
            },
        ];
        // Alphabetical by slug, events and categories interleaved — not
        // grouped by kind.
        expect(historySitemapPaths(mixed, mixedBooks)).toEqual([
            "/biblical-history",
            "/biblical-history/alpha",
            "/biblical-history/zebra",
        ]);
    });

    test("emits nothing extra when manifest.categories is empty", () => {
        expect(historySitemapPaths({ ...manifest, categories: [] }, books)).toEqual([
            "/biblical-history",
            "/biblical-history/creation",
        ]);
    });
});

describe("verified chapter manifest", () => {
    test("covers all 66 books and 1,189 chapters", () => {
        const total = Object.values(chapterCounts).reduce(
            (sum, count) => sum + count,
            0,
        );
        expect(Object.keys(chapterCounts)).toHaveLength(66);
        expect(total).toBe(1189);
    });

    test("every chapter count is a positive integer", () => {
        for (const [book, count] of Object.entries(chapterCounts)) {
            expect(
                Number.isInteger(count) && count >= 1,
                `${book} has an invalid chapter count`,
            ).toBe(true);
        }
    });
});

describe("production sitemap output", () => {
    test("contains only canonical chapter, public, and published History URLs", () => {
        const historyPaths = publishedHistoryPaths();
        expect(historyPaths).toEqual(BH_PATHS);
        const xml = buildSitemapXml(SITE_URL, chapterCounts, ["/", "/about", "/privacy", "/terms", "/trace-the-doctrine", ...historyPaths]);
        const urls = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map(([, url]) => url);
        expect(urls).toHaveLength(1189 + 5 + BH_PATHS.length);
        expect(new Set(urls).size).toBe(urls.length);
        expect(urls[0]).toBe("https://studygnosis.com/bible/Genesis/1");
        expect(urls[1188]).toBe("https://studygnosis.com/bible/Revelation/22");
        expect(urls.slice(1189)).toEqual(["/", "/about", "/privacy", "/terms", "/trace-the-doctrine", ...BH_PATHS].map(path => `${SITE_URL}${path}`));
        expect(urls).not.toContain(`${SITE_URL}/biblical-history/books`);
    });

    test("the committed public/sitemap.xml matches the generator output", () => {
        // Vitest rewrites import.meta.url, so locate the file from the
        // working directory instead: tests always run from frontend/.
        const committed = readFileSync(
            path.join(process.cwd(), "public/sitemap.xml"),
            "utf8",
        );
        expect(committed).toBe(
            buildSitemapXml(SITE_URL, chapterCounts, ["/", "/about", "/privacy", "/terms", "/trace-the-doctrine", ...publishedHistoryPaths()]),
        );
    });
});
