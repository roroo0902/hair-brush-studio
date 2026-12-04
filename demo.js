(() => {
  'use strict';

  // An original portrait painted in a 720 × 760 coordinate system.
  function create() {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 950;
    const ctx = canvas.getContext('2d');
    ctx.scale(1.25, 1.25);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    function shape(path, fill, stroke, width = 1) {
      const p = new Path2D(path);
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill(p);
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width;
        ctx.stroke(p);
      }
    }

    function line(path, color, width) {
      shape(path, null, color, width);
    }

    function gradient(x1, y1, x2, y2, colors) {
      const paint = ctx.createLinearGradient(x1, y1, x2, y2);
      colors.forEach(([stop, color]) => paint.addColorStop(stop, color));
      return paint;
    }

    let seed = 4179;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }

    ctx.fillStyle = gradient(60, 0, 690, 760, [[0, '#edf0df'], [0.45, '#d9ddc7'], [1, '#b8c5ad']]);
    ctx.fillRect(0, 0, 720, 760);

    // Soft afternoon light passing through a window.
    ctx.save();
    ctx.filter = 'blur(2px)';
    shape('M-20 34 L480 -20 L641 -20 L-20 478 Z', '#fff3d63f');
    shape('M-30 541 L736 54 L736 133 L-30 669 Z', '#fff3d638');
    ctx.restore();
    ctx.fillStyle = '#fff3d3a0';
    ctx.beginPath();
    ctx.arc(359, 298, 207, 0, Math.PI * 2);
    ctx.fill();

    // Out-of-focus leaves sit behind the subject, away from the editing area.
    ctx.save();
    ctx.filter = 'blur(6px)';
    ctx.globalAlpha = 0.28;
    line('M742 -22 C689 46 676 124 609 195 M692 66 Q649 81 627 121 M674 108 Q701 126 715 155', '#6c846d', 5);
    for (const path of [
      'M692 65 Q647 62 632 91 Q665 96 692 65 Z',
      'M675 107 Q701 68 727 67 Q722 99 675 107 Z',
      'M653 143 Q614 125 597 143 Q620 161 653 143 Z',
      'M640 162 Q676 152 682 126 Q651 135 640 162 Z',
      'M709 146 Q725 119 746 120 Q737 144 709 146 Z',
      'M717 33 Q697 4 684 7 Q681 33 717 33 Z'
    ]) shape(path, '#758b70');
    ctx.restore();

    // Underpainting for the tucked hair and low, loose bun.
    shape('M436 164 C495 113 557 145 565 212 C582 215 600 236 602 259 C626 296 607 334 580 345 C574 370 544 383 521 379 C491 389 465 376 453 359 C418 328 413 219 436 164 Z',
      gradient(431, 158, 596, 375, [[0, '#41352e'], [0.38, '#504137'], [0.76, '#2d2c29'], [1, '#454038']]));
    for (let i = 0; i < 15; i++) {
      const o = i * 2.1;
      line(`M${529 + o * 0.15} ${220 + o} C${554 + o} ${208 + o * 0.4} ${610 + o * 0.12} ${242 + o} ${588 - o * 0.2} ${283 + o}`,
        i % 4 === 0 ? '#ac8d6d46' : '#191e1c39', 0.7 + random() * 1.8);
      line(`M${590 - o * 0.1} ${285 + o * 0.24} Q${584 - o * 0.4} ${348 + o * 0.7} ${506 - o * 0.24} ${356 - o * 0.45}`, '#98806832', 1.3);
    }
    line('M566 223 Q620 230 612 280 M591 333 Q583 380 541 386 M501 376 Q476 393 466 382', '#4f443c78', 1.5);

    // Neck and its shadow are painted below the face and jacket.
    shape('M366 389 C373 426 378 464 362 490 C351 506 326 518 301 528 C326 568 387 609 434 603 C485 592 520 542 524 500 C498 483 476 463 465 438 C456 412 456 386 461 350 Z',
      gradient(336, 427, 490, 548, [[0, '#c78b6c'], [0.52, '#dcaa89'], [1, '#efc7a5']]));
    shape('M366 401 C384 419 426 398 451 373 C440 409 409 449 372 472 C375 450 371 425 366 401 Z', '#ae73603f');
    line('M467 448 C475 477 498 495 510 501', '#ad796156', 2.2);

    // Relaxed work jacket with an open collar and warm ecru undershirt.
    shape('M299 526 C268 534 232 544 196 558 C150 575 115 617 94 675 L65 760 L673 760 C657 684 625 607 587 561 C569 540 544 521 517 507 C482 565 432 595 395 593 C359 591 324 556 299 526 Z',
      gradient(147, 547, 620, 756, [[0, '#87998a'], [0.46, '#698475'], [1, '#496b62']]));
    shape('M310 527 C344 551 368 562 396 567 C437 565 482 542 507 519 C490 578 456 657 426 760 L354 760 C347 679 322 590 310 527 Z',
      gradient(348, 544, 457, 733, [[0, '#e2d8bd'], [0.42, '#f4e8cd'], [1, '#cfc3a7']]));
    line('M319 541 Q392 621 493 544', '#ad9e8477', 2.4);
    shape('M359 492 C340 508 322 521 300 526 C277 536 259 547 239 567 L284 582 L280 602 C311 641 338 706 351 760 L378 760 C360 667 334 584 322 541 Z',
      gradient(259, 525, 361, 731, [[0, '#a1ad98'], [1, '#748a79']]));
    shape('M490 480 Q512 492 527 504 Q557 529 572 554 L528 570 L537 590 C503 628 465 698 440 760 L410 760 C435 674 469 586 495 536 Q503 511 490 480 Z',
      gradient(458, 517, 556, 624, [[0, '#91a18d'], [1, '#59786c']]));
    line('M240 568 L285 582 L280 603 Q329 674 348 750 M572 554 L527 570 L536 590 Q476 670 443 752', '#536c5d88', 1.8);
    line('M187 580 C179 628 191 689 205 760 M574 574 Q613 649 620 760', '#3c655a54', 2);
    line('M150 650 Q177 669 193 704 M588 624 Q548 659 548 693', '#a0ad922b', 4);

    // Asymmetric profile, with the forehead and temple left clear for brush trials.
    shape('M465 177 C419 145 359 163 334 209 C321 233 325 261 317 285 C314 293 307 301 307 308 C307 314 309 320 307 325 C300 338 279 353 278 360 C277 367 289 370 299 371 C302 373 301 380 299 385 C298 388 302 392 307 394 C304 397 303 401 305 404 C309 409 315 408 317 414 C321 425 326 437 340 440 C364 447 402 430 427 411 C443 399 453 380 462 360 C494 326 514 209 465 177 Z',
      gradient(298, 256, 484, 407, [[0, '#edbd94'], [0.34, '#edbb94'], [0.73, '#d59c7c'], [1, '#b98369']]));
    shape('M306 324 C320 306 341 299 356 300 C343 312 330 322 325 333 C319 343 322 352 319 357 C308 355 299 352 291 356 Q301 342 306 324 Z', '#d79d7954');
    shape('M335 337 Q359 322 387 322 Q365 348 335 355 Z', '#df9d813b');
    shape('M278 361 C280 366 290 368 296 367 Q305 357 317 363 C311 365 309 369 304 371 Q283 374 278 361 Z', '#bd806961');
    line('M292 367 Q300 363 304 367', '#916956', 2.4);
    shape('M299 385 Q306 385 313 383 Q318 385 323 387 Q333 388 338 386 C329 393 314 397 305 394 Q300 392 299 389 Z', '#ad7161');
    shape('M306 395 Q318 396 330 391 C324 400 315 405 308 403 Q304 401 306 395 Z', '#cf8d76');
    line('M301 392 Q313 397 334 388', '#8b5c505e', 1.3);
    line('M317 414 Q320 409 328 410', '#ad796250', 1.5);
    line('M339 435 Q365 440 402 416', '#f5c7a33d', 2.5);

    // A single closed, downcast eye keeps the expression quiet.
    shape('M311 301 Q324 285 345 285 Q355 284 365 290 C349 289 333 296 322 301 Q315 304 311 301 Z', '#59473b');
    line('M316 300 Q333 288 352 288', '#8b6c503d', 1);
    shape('M310 318 Q327 324 346 310 C338 320 321 326 310 322 L305 319 Q309 320 310 318 Z', '#544238');
    line('M310 319 L305 315 M314 321 L308 316 M320 322 L315 318', '#564638c9', 1.2);
    line('M315 311 Q327 309 339 304 M321 328 Q335 326 343 320', '#b57d654d', 1.4);

    // Ear and fine gold hoop, in front of the bun.
    shape('M428 308 C442 284 463 283 471 301 C479 322 460 354 442 361 C430 366 424 355 428 343 Z',
      gradient(427, 292, 470, 355, [[0, '#ca906f'], [0.55, '#e4ac87'], [1, '#ebb895']]));
    line('M438 332 C435 315 447 299 457 301 C465 302 464 314 461 319 M455 313 C450 312 447 317 448 323 Q455 327 446 337', '#b57e657a', 2.4);
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(443, 360, 9, 15, 0.2, -1.04, 4.6);
    ctx.strokeStyle = '#8f784c';
    ctx.lineWidth = 3.8;
    ctx.stroke();
    ctx.strokeStyle = '#f1d186';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();

    // Sculpted waves follow the large shape of the hair, then narrow at the tips.
    shape('M313 274 C301 254 300 227 309 198 C296 175 307 146 327 130 C344 104 370 92 396 91 C430 77 471 83 494 99 C531 106 555 135 564 172 C578 201 567 250 547 273 C525 299 498 310 468 327 C471 309 468 293 458 288 C447 281 435 289 430 304 Q422 324 416 347 C412 329 418 302 411 288 C392 264 378 230 374 203 Q350 230 332 246 C322 255 315 265 313 274 Z',
      gradient(319, 110, 544, 307, [[0, '#695044'], [0.28, '#463a34'], [0.64, '#39332f'], [0.93, '#292e2c']]));
    shape('M311 221 C307 193 326 164 353 141 C373 124 392 119 415 117 C382 130 367 154 350 184 C340 201 326 213 311 221 Z', '#72574470');
    shape('M338 158 C352 120 387 97 426 96 C456 95 485 104 509 119 C471 106 443 107 417 113 C379 121 362 138 338 158 Z', '#99765b45');
    shape('M375 184 C408 144 460 145 501 165 C530 179 547 203 552 220 C534 192 510 179 476 174 C432 167 403 176 382 197 Z', '#84655042');
    shape('M394 215 C418 189 447 184 477 188 C507 190 528 201 540 214 C506 195 465 195 440 211 C435 228 441 251 453 272 C427 258 410 243 394 215 Z', '#51403691');
    shape('M398 213 C408 247 438 272 462 283 C448 282 442 290 436 307 C432 288 427 279 418 265 C406 250 401 231 398 213 Z', '#302e2b');
    for (let i = 0; i < 28; i++) {
      const n = i / 27;
      line(`M${311 + 24 * n} ${251 - 67 * n} C${332 + 18 * n} ${205 - 80 * n} ${353 + 33 * n} ${116 - 33 * n} ${427 + 85 * n} ${106 + 20 * n}`,
        i % 5 === 0 ? '#b28a6950' : '#91745a25', 0.6 + random() * 1.1);
      line(`M${379 + 18 * n} ${194 + 23 * n} C${418 + 11 * n} ${130 + 65 * n} ${537 + 12 * n} ${143 + 41 * n} ${553 - 20 * n} ${218 + 49 * n}`,
        i % 4 === 0 ? '#ad866345' : '#95775c24', 0.6 + random() * 1.1);
    }
    shape('M373 174 Q381 196 360 223 C345 245 330 254 326 276 C326 257 333 246 343 231 Q364 207 373 174 Z', '#47382f');
    shape('M383 187 C381 213 386 236 401 254 C412 270 419 286 412 310 Q415 290 402 275 C381 251 367 223 373 204 Z', '#493a32');
    line('M364 204 C354 236 327 248 320 274 Q318 281 318 287', '#524238c9', 1.9);
    line('M386 218 C390 249 421 268 423 303 Q422 317 419 325', '#514038d9', 2);
    line('M355 119 Q383 84 426 86 M314 191 Q303 166 318 147 M497 107 Q529 113 548 145', '#5e4c3e92', 1.2);
    line('M479 321 C478 349 460 367 468 390 C473 401 479 406 476 414', '#514239ad', 1.7);

    // Light paper grain ties the large areas of flat colour together.
    const grain = document.createElement('canvas');
    grain.width = grain.height = 180;
    const g = grain.getContext('2d');
    const dots = g.createImageData(grain.width, grain.height);
    for (let i = 0; i < dots.data.length; i += 4) {
      const tone = random() < 0.52 ? 42 : 255;
      dots.data[i] = dots.data[i + 1] = dots.data[i + 2] = tone;
      dots.data[i + 3] = Math.floor(random() * 12);
    }
    g.putImageData(dots, 0, 0);
    ctx.fillStyle = ctx.createPattern(grain, 'repeat');
    ctx.fillRect(0, 0, 720, 760);
    return canvas;
  }

  window.BrushDemo = { create };
})();
