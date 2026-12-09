> 公開 repo 收錄 7 首。中文〈小星星〉的歌詞公版狀態把握不足，只放在本機 `data/examples/local/`（不進版控）；公開版改收英文原詞的 Twinkle, Twinkle, Little Star。

# Public-domain built-in examples: sources and notes

All seven files validate with `mst validate`: 0 errors, 0 warnings. The only info items are the `# ?` flags listed below. `mst inspect` shows every bar with correct beats (✓) and every lyric line fully matched ✓.

Melodies are simple lead-sheet lines with chord symbols that I wrote myself. They copy no modern arrangement. I checked the notes against these references, not memory alone:

- **Amazing Grace**: the LilyPond score in the Wikipedia article.
- **Silent Night**: the LilyPond score in the Wikipedia article.
- **Joy to the World**: the Wikipedia LilyPond score, transcribed from Mason's *The Modern Psalmist* (1839).
- **EBENEZER**: the Wikipedia LilyPond score, cross-checked with a melody MIDI from flutetunes.com and the hymnary.org incipit.
- **Jesus Loves Me**: a letter-name transcription, cross-checked with a melody MIDI from flutetunes.com and the hymnary.org incipit.

All words are the original English texts, or anonymous Chinese folk lyrics. No modern Chinese hymn translation is used.

---

## 1. Jesus Loves Me — `jesus-loves-me.mst` (C, 4/4)
- **Words:** Anna Bartlett Warner (1820–1915). Written for the novel *Say and Seal* (1860).
- **Refrain and tune (JESUS LOVES ME):** William Batchelder Bradbury (1816–1868). Published in *The Golden Shower* (1862).
- **Why it is public domain:** published in 1860–62. Both authors died more than 100 years ago.
- **Stanzas used:** 1 ("Jesus loves me! this I know") and 2 ("Jesus loves me! He who died / Heaven's gate to open wide"), both Warner's original wording, plus Bradbury's refrain.
- **Confidence:** high. Pitches match a published letter-name transcription and the hymnary incipit 53323 55661 66555. Rhythm follows the flutetunes melody MIDI.
- **`# ?` bars:** none.

## 2. O the Deep, Deep Love of Jesus — `deep-love-of-jesus.mst` (Em, 4/4)
- **Words:** Samuel Trevor Francis (1834–1925). Written 1875.
- **Tune:** EBENEZER, also called TON-Y-BOTEL, by Thomas John Williams (1869–1944). Dated 1890.
- **Why it is public domain:**
  - Words: the author died in 1925, and the text was published in the 19th century.
  - Tune: published 1890, so it is public domain in the US (published before 1931). The composer died in 1944, so his life + 70 years ended in 2014 and it is public domain in the EU/UK too. Hymnary lists it as Public Domain.
- **Stanzas used:** 1 and 2 of Francis's text.
  - Stanza 1 line 8 is written as "to Thy glorious rest above". Some sources print "to my glorious rest above"; check against your preferred text.
- **Notation:** the source is 4/2. I halved all note values to 4/4: each 4/2 bar became one 4/4 bar, and the quarter-note triplets became eighth-note triplets. Key Em; scale degrees count from relative G major, as the spec requires.
- **Confidence:**
  - Melody: high. The Wikipedia score, the flutetunes MIDI and the hymnary incipit 11232 12234 32154 all agree.
  - Underlay: medium-high. I fitted one syllable to each half-bar beat and sang the triplets and dotted pairs as slurs on one syllable. That is the only fit that gives 8.7.8.7 per two bars.
- **`# ?` bars:** line 16 (the first melody line, bars 1–2), flagging that underlay rule for the whole song.

## 3. Amazing Grace — `amazing-grace.mst` (G, 3/4, pickup)
- **Words:** John Newton (1725–1807). *Olney Hymns* (1779).
- **Tune:** NEW BRITAIN, an anonymous American folk melody.
  - First printed in *Virginia Harmony* (1831) as "Gallaher" and "St. Mary".
  - Associated with these words in William Walker's *Southern Harmony* (1835).
- **Why it is public domain:** 18th- and 19th-century publications by anonymous or long-dead authors.
- **Stanzas used:** 1 ("Amazing grace! how sweet the sound") and 2 ("'Twas grace that taught my heart to fear"), as in *Olney Hymns*, with modern spelling ("saved", "relieved").
  - I deliberately left out "When we've been there ten thousand years". Newton did not write it; it was added later.
- **Confidence:** high. Notes and slurs follow the Wikipedia score.
- **`# ?` bars:** none.

## 4. 兩隻老虎 Two Tigers — `two-tigers.mst` (C, 4/4)
- **Tune:** *Frère Jacques*, a French traditional round. It was in print by about 1780. Public domain.
- **Chinese words:** anonymous folk children's song. No known author, and it has been sung in China and Taiwan since the first half of the 20th century. The same tune also carried the 1920s revolutionary song 〈打倒列強〉, which suggests the folk version is old.
- **Wording choice:** I used the common Taiwan wording 「一隻沒有耳朵，一隻沒有尾巴」. A widely sung variant is 「一隻沒有眼睛」.
- **Public-domain confidence:** reasonably confident, around 80%. It is universally treated as traditional or anonymous. I know of no attributed author or copyright claim. Because the exact origin isn't documented, though, I can't prove it.
- **`# ?` bars:** none for music (the melody is certain).

## 5. 小星星 Little Star — `little-star.mst` (C, 4/4)
- **Tune:** "Ah! vous dirai-je, maman", French traditional, printed 1761. Public domain.
- **Chinese words:** 「一閃一閃亮晶晶，滿天都是小星星，掛在天上放光明，好像許多小眼睛」 is an anonymous folk lyric found in countless children's books. The usual repeat of lines 1–2 closes the song.
  - Variant: 「掛在天空放光明」.
- **Public-domain confidence:** moderate, around 70%.
  - It is generally treated as anonymous and traditional, and I know of no author or copyright claim.
  - But it is less clearly old than 兩隻老虎. It may be a 20th-century translation of the English "Twinkle, Twinkle" by an unrecorded translator.
  - **Flag:** worth a quick check before shipping in a public repo.
- **`# ?` bars:** none for music.

## 6. Silent Night — `silent-night.mst` (C, 6/8)
- **Words:** Joseph Mohr (1792–1848). German "Stille Nacht", 1816.
- **English words:** John Freeman Young (1820–1885), published 1859.
- **Tune:** STILLE NACHT, Franz Xaver Gruber (1787–1863), 1818.
- **Why it is public domain:** all three died in the 19th century.
- **Stanzas used:** Young's stanzas 1 ("Silent night, holy night, All is calm, all is bright") and 2 ("Shepherds quake at the sight ... Christ, the Saviour, is born!").
- **Melody:** the commonly sung form, which is the Wikipedia "contemporary version".
  - Slurs where both stanzas need them: "Si-", "ho-", "Mo-ther", "peace", "Sleep".
  - Stanza 2 uses a `-` melisma for "Al-le - lu-ia" in bar 8.
- **Confidence:** high.
- **`# ?` bars:** none.

## 7. Joy to the World — `joy-to-the-world.mst` (D, 2/4)
- **Words:** Isaac Watts (1674–1748). *The Psalms of David Imitated* (1719), Psalm 98.
- **Tune:** ANTIOCH, arranged by Lowell Mason (1792–1872). *The Modern Psalmist* (1839).
- **Why it is public domain:** published 1719 and 1839, and both men died in the 18th and 19th centuries.
- **Stanzas used:**
  - 1 ("Joy to the world! the Lord is come").
  - 2 ("Joy to the earth! the Saviour reigns; Let men their songs employ" — Watts' original wording).
  - "Heaven" is underlaid as two syllables, as it is commonly sung. Watts wrote "Heav'n".
- **Confidence:** melody high (Mason's soprano line). The underlay of the repeated endings is medium.
- **`# ?` bars:**
  - Line 22, bar 12: I added a slur on "na-ture" (A.–G) so the 2-syllable "hea-ven" fits. Mason only beams these notes.
  - Line 28, bars 17–20: the stanza 2 underlay of "Re-peat, re-peat the sound-ing joy" is my own fit.

---

## Not included: Love Divine, All Loves Excelling
- The words (Charles Wesley 1747) and the tunes are public domain:
  - HYFRYDOL: R. H. Prichard, 1811–1887.
  - BEECHER: John Zundel, 1815–1882.
- I couldn't find a source that let me fit the words to the notes confidently.
  - The only full HYFRYDOL melody I found was a 4-part MIDI. Its note and rhythm grouping didn't line up with 8.7.8.7 in a way I could check.
  - I don't know BEECHER well enough to write it from memory.
- Rather than ship a doubtful melody, I left it out. That gives 7 songs, within the requested 7–8.


## Twinkle, Twinkle, Little Star (`twinkle-little-star.mst`)

- **Words:** Jane Taylor (1783–1824), "The Star", first published in *Rhymes for the Nursery* (1806). Stanza 1 only.
- **Tune:** French folk melody "Ah! vous dirai-je, maman", first published 1761 (anonymous).
- **Why public domain:** words published 1806, author died 1824; tune published 1761, anonymous. Public domain everywhere.
- **Chords:** own simple I–IV–V harmonization.
- **Confidence:** high. No flagged bars.
