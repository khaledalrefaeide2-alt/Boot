// قالب تقرير الحملة. البيانات كلّها من data.json نصوصاً جاهزة، ولا يُقيَّم منها شيء.
#let d = json("/data.json")
#let brand = rgb("#063c30")
#let green = rgb("#08735b")
#let gold = rgb("#ac762a")
#let soft = rgb("#eff3ee")
#let rule = rgb("#d5dfd7")
#let muted = rgb("#50645d")
#let ink = rgb("#16302a")
#let tones = (up: rgb("#147339"), down: rgb("#c0262d"), flat: muted)
#let palette = (green, gold, rgb("#295fd4"), rgb("#7a8f87"))

// الأرقام والروابط تُعزل يساريةً كي لا تنقلب علامتها ونسبتها داخل السطر العربي
#let num(s) = box(text(dir: ltr, s))
#let small(body, fill: muted) = text(size: 8pt, fill: fill, body)

#let section(title, body) = {
  block(above: 18pt, below: 9pt, sticky: true, {
    box(width: 4pt, height: 13pt, fill: gold, radius: 1pt, baseline: 2pt)
    h(7pt)
    text(size: 14pt, weight: 700, fill: brand, title)
  })
  body
}

#let column-chart(items, key, axis, color, height: 4cm) = layout(size => {
  let gutter = 1.5cm
  let width = size.width - gutter
  let step = width / calc.max(1, items.len())
  let every = calc.max(1, calc.ceil(items.len() / 9))
  box(width: size.width, height: height + 14pt, {
    for tick in axis.ticks {
      let y = height * (1 - tick.at / axis.max)
      place(top + left, dy: y, line(length: width, stroke: 0.5pt + rule))
      place(top + left, dx: width + 5pt, dy: y - 4pt, text(size: 7pt, fill: muted, dir: ltr, tick.label))
    }
    // الزمن من اليمين إلى اليسار، كما ترسمه المنصة
    for (index, item) in items.enumerate() {
      let left-edge = width - (index + 1) * step
      let value = item.at(key)
      if value > 0 {
        let h = calc.max(1pt, height * value / axis.max)
        place(top + left, dx: left-edge + step * 0.16, dy: height - h,
          rect(width: step * 0.68, height: h, fill: color, radius: (top-left: 1.5pt, top-right: 1.5pt)))
      }
      if calc.rem(index, every) == 0 {
        place(top + left, dx: left-edge + step / 2 - 0.8cm, dy: height + 4pt,
          box(width: 1.6cm, align(center, text(size: 7pt, fill: muted, item.label))))
      }
    }
  })
})

#let bar(ratio, color: green, height: 6pt) = box(width: 100%, height: height, fill: soft, radius: 3pt, clip: true,
  if ratio > 0 { align(right + top, rect(width: calc.min(1, ratio) * 100%, height: 100%, fill: color)) })

#let ranked(rows) = for row in rows {
  block(below: 7pt, breakable: false, {
    grid(columns: (1fr, auto), text(size: 9pt, weight: 600, row.name), text(size: 9pt, num(row.engagement)))
    v(-3pt)
    bar(row.bar)
  })
}

#let split-chart(parts) = {
  let total = parts.map(part => part.amount).sum()
  if total > 0 {
    box(width: 100%, height: 14pt, radius: 3pt, clip: true, stack(dir: rtl,
      ..parts.enumerate().filter(((_, part)) => part.amount > 0)
        .map(((index, part)) => rect(width: part.amount / total * 100%, height: 14pt, fill: palette.at(index), stroke: 0.6pt + white))))
  }
  grid(columns: (1fr,) * 4, column-gutter: 8pt, ..parts.enumerate().map(((index, part)) => [
    #box(width: 7pt, height: 7pt, radius: 2pt, fill: palette.at(index)) #text(size: 8.5pt, part.label) \
    #text(size: 10pt, weight: 600, num(part.value)) #small(num(part.share))
  ]))
}

#let head-row(..titles) = table.header(..titles.pos().map(title => text(size: 8.5pt, weight: 600, fill: white, title)))
#let data-table(columns, titles, rows) = {
  set text(size: 8.5pt)
  table(columns: columns, inset: (x: 6pt, y: 6pt), align: (x, _) => if x == 0 { right + horizon } else { center + horizon },
    stroke: (_, y) => if y > 0 { (bottom: 0.5pt + rule) }, fill: (_, y) => if y == 0 { brand } else if calc.even(y) { soft.lighten(45%) },
    head-row(..titles), ..rows.flatten())
}

#set text(font: ("IBM Plex Sans Arabic", "Noto Emoji"), lang: "ar", dir: rtl, size: 10pt, fill: ink)
#set par(leading: 0.85em, spacing: 0.95em)

#let engagement-chart() = column-chart(d.buckets, "engagement", d.engagementAxis, green)
#let posts-chart() = column-chart(d.buckets, "posts", d.postsAxis, gold, height: 2.8cm)

#let report() = {
  set document(title: d.title, author: d.owner)
  // بلا خلفية: المعاينة ترسم خلفية كلّ صفحةٍ في موضع الأولى، فتغطّيها
  set page(paper: "a4", margin: 0pt, footer: none, header: none, fill: none)

  // ── الغلاف ──
  block(width: 100%, height: 100%, fill: white, {
    let art-height = 12.6cm
    place(top, box(width: 100%, height: art-height, clip: true, image(if d.campaign.hasCover { "/cover.jpg" } else { "/art.jpg" }, width: 100%, height: art-height, fit: "cover")))
    place(top, dy: art-height - 3pt, rect(width: 100%, height: 3pt, fill: gold))
    place(top, rect(width: 100%, height: 1.7cm, fill: brand.transparentize(12%), inset: (x: 2cm),
      align(horizon, grid(columns: (1fr, auto), text(fill: white, weight: 600, size: 11pt, d.owner), text(fill: white, size: 10pt, d.typeLabel)))))
    place(top, dy: art-height, block(width: 100%, inset: (x: 2cm, top: 1.2cm), {
      text(size: 11pt, weight: 600, fill: gold, d.typeLabel)
      v(2pt)
      par(leading: 0.65em, text(size: 25pt, weight: 700, fill: brand, d.campaign.name))
      if d.title != d.typeLabel + " — " + d.campaign.name { text(size: 13pt, fill: muted, d.title) }
      v(8pt)
      text(size: 12pt, d.period)
      v(14pt)
      grid(columns: (1fr, 1fr), column-gutter: 18pt, row-gutter: 11pt,
        ..d.campaign.facts.slice(0, calc.min(6, d.campaign.facts.len())).map(fact => [#small(fact.label) \ #text(size: 10pt, weight: 600, fact.text)]))
    }))
    place(bottom, block(width: 100%, inset: (x: 2cm, bottom: 1.4cm), {
      line(length: 100%, stroke: 0.6pt + rule)
      v(2pt)
      grid(columns: (1fr, auto),
        text(size: 9pt, weight: 600, fill: if d.draft { tones.down } else { tones.up }, d.stamp),
        small([النسخة #num(d.revision) · أُنشئ #d.createdAt]))
    }))
  })

  set page(margin: (x: 1.9cm, top: 2.3cm, bottom: 2cm),
    header: { grid(columns: (1fr, auto), small(d.campaign.name), small(d.period)); v(-5pt); line(length: 100%, stroke: 0.6pt + gold) },
    footer: context grid(columns: (1fr, auto),
      small(if d.draft { text(fill: tones.down, d.stamp) } else { d.stamp }),
      small([صفحة #num(str(counter(page).get().first() - 1)) من #num(str(counter(page).final().first() - 1))])))

  let story(key) = {
    let part = d.narrative.find(part => part.key == key)
    if part.lines.len() > 0 {
      section(part.label, {
        for line in part.lines { par(line) }
        small(part.origin)
      })
    }
  }

  story("summary")

  if d.campaign.description.len() + d.campaign.objectives.len() > 0 {
    section("الحملة وأهدافها", {
      for line in d.campaign.description { par(line) }
      if d.campaign.objectives.len() > 0 { list(marker: text(fill: gold, "◆"), spacing: 0.9em, ..d.campaign.objectives) }
    })
  }

  section("الأرقام العامة", {
    grid(columns: (1fr, 1fr, 1fr), gutter: 9pt, ..d.cards.map(card => block(width: 100%, height: 2.3cm, fill: soft, radius: 5pt, inset: 10pt, {
      small(card.label)
      v(-4pt)
      text(size: if card.value == "غير متاح" { 12pt } else { 16pt }, weight: 700, fill: brand, num(card.value))
      if card.change != none { h(6pt); text(size: 9pt, weight: 600, fill: tones.at(card.change.direction), num(card.change.text)) }
      v(-5pt)
      small(card.hint)
    })))
    if d.previousPeriod != none { small([نسب التغيّر مقارنةً بالفترة السابقة: #d.previousPeriod]) }
    v(4pt)
    split-chart(d.split)
  })

  if d.kpis.len() > 0 {
    section("تحقّق الأهداف", {
      if d.percent != none {
        grid(columns: (auto, 1fr), column-gutter: 12pt, align: horizon, text(size: 20pt, weight: 700, fill: brand, num(d.percent.text)), bar(d.percent.ratio, height: 9pt))
        small("متوسط نسب المؤشرات التي لها قيمة، وكلّ مؤشر حتى 100٪ على الأكثر.")
      }
      data-table((1.7fr, 1.2fr, 1fr, 1.5fr, 2fr), ("المؤشر", "المستهدف", "المحقّق", "نسبة التحقّق", "المصدر"),
        d.kpis.map(kpi => (kpi.label, kpi.target, num(kpi.value),
          if kpi.ratio == none { "—" } else { grid(columns: (1fr, auto), column-gutter: 5pt, align: horizon, bar(kpi.ratio, height: 5pt), num(kpi.percent)) }, small(kpi.source))))
    })
  }

  if d.buckets.len() > 0 {
    section("التطور الزمني", {
      block(breakable: false, { text(size: 10pt, weight: 600, [التفاعل #d.seriesUnit]); engagement-chart() })
      block(breakable: false, { text(size: 10pt, weight: 600, [المنشورات #d.seriesUnit]); posts-chart() })
      small("التفاعل محسوب على يوم نشر المنشور، لا على يوم وقوع التفاعل.")
    })
  }

  let group-table(rows, name) = data-table((2.4fr, 1fr, 1fr, 1.1fr, 1.1fr, 1.1fr),
    (name, "المنصة", "المنشورات", "المشاهدات", "التفاعل", "متوسط المنشور"),
    rows.map(row => (row.name, row.platform, num(row.posts), num(row.views), num(row.engagement), num(row.average))))
  if d.platforms.len() > 0 {
    section("أداء المنصات", { ranked(d.platforms); group-table(d.platforms, "المنصة") })
    section("أداء الحسابات", {
      group-table(d.accounts, "الحساب")
      if d.moreAccounts > 0 { small([و#num(str(d.moreAccounts)) من الحسابات الأخرى، وهي في ملف Excel.]) }
    })
  }

  if d.topPosts.len() > 0 {
    section("أبرز المنشورات", for (index, post) in d.topPosts.enumerate() {
      block(breakable: false, width: 100%, stroke: 0.6pt + rule, radius: 5pt, inset: 9pt, below: 8pt,
        grid(columns: if post.hasImage { (3.4cm, 1fr) } else { (1fr,) }, column-gutter: 10pt,
          ..if post.hasImage { (box(radius: 4pt, clip: true, image("/post-" + str(index) + ".jpg", width: 3.4cm)),) },
          {
            text(size: 9pt, weight: 600, post.account)
            small([ · #post.platform · #post.publishedAt])
            par(leading: 0.7em, text(size: 9pt, post.text))
            for metric in post.metrics { box(small([#metric.label #text(weight: 600, fill: ink, num(metric.value))])); h(9pt) }
            if post.url != "" { linebreak(); link(post.url, text(size: 7.5pt, fill: green, num(if post.url.len() > 95 { "عرض المنشور" } else { post.url }))) }
          }))
    })
  }

  if d.tasks.len() > 0 {
    section("نتائج المهام", data-table((2fr, 1.2fr, 1.2fr, 1.2fr, 2fr), ("المهمة", "الحالة", "المكلَّف", "الموعد", "النتيجة"),
      d.tasks.map(task => (task.title, task.status, task.assignee, task.dueDate, task.result))))
  }
  if d.materials.len() > 0 {
    section("المواد", data-table((2.2fr, 1fr, 1fr, 1.2fr, 1fr), ("المادة", "النوع", "الحالة", "الموعد", "منشوراتها"),
      d.materials.map(item => (item.title, item.kind, item.status, item.dueDate, num(item.posts)))))
  }

  story("notes")
  story("recommendations")
  section("قراءة الأرقام", {
    set text(size: 9pt)
    list(marker: text(fill: gold, "◆"), spacing: 0.9em, ..d.dataNotes, [آخر تحديث لبيانات المنشورات: #d.dataUpdatedAt])
  })
}

#let chart(body) = { set page(width: 17cm, height: auto, margin: 4pt, fill: white); body }
#if d.only == "engagement" { chart(engagement-chart()) } else if d.only == "posts" { chart(posts-chart()) } else if d.only == "platforms" { chart(ranked(d.platforms)) } else if d.only == "split" { chart(split-chart(d.split)) } else { report() }
