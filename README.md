# Claude Dungeon Master for FoundryVTT

Claude runs a D&D 5e (2014 rules) game inside FoundryVTT. You talk to the DM in Foundry chat, in public and in private. It asks you for rolls, reads the characters' sheets and changes them, looks things up in your compendiums and remembers the story. It plays companions who travel with you, shows your scenes, puts monsters on them and runs fights. It puts your maps on the table, and ones painted for your campaign, and draws dungeons of its own with walls, doors and torches.

- [You need](#you-need)
- [Set up](#set-up)
- [Play](#play)
- [Environment variables](#environment-variables)
- [npm scripts](#npm-scripts)
- [Other scripts](#other-scripts)
- [Layout](#layout)
- [Licences](#licences)
- [Art and audio accounts](#art-and-audio-accounts)

The design is in [docs/plan.md](docs/plan.md).

## You need

- FoundryVTT 13 (licensed, on this PC) with the `dnd5e` system 5.2.5
- Node 22.22, 24.15 or 26 and later
- Docker Desktop, for Postgres
- Claude Code, signed in with a Claude subscription, or an Anthropic API key
- OpenArt and SFX Engine accounts, only for art and audio

## Set up

Run every command from the repository root.

### 1. Install

    npm ci
    npm run browser:install
    npm run db:up

Run `browser:install` again after every `npm ci`: the browser is kept in `node_modules`.

### 2. Settings

Copy `.env.example` to `.env`. `.env` holds secrets and is never committed. Fill in at least:

- `BRIDGE_TOKEN`, to the output of `node -p "require('crypto').randomBytes(32).toString('hex')"`
- `FOUNDRY_DM_USER` and `FOUNDRY_DM_PASSWORD`, the Foundry user you make in the next step

Then choose who plays the DM.

**Your Claude subscription** (`GM_PROVIDER=agent-sdk`, the default). For playing on this PC only. It uses your Claude Code sign-in, and that way Claude Code also gives the model your account's email address. To keep the email out, give the DM its own token:

1. Run `claude setup-token` in your terminal and approve it in the browser.
2. Put the token it prints in `.env` as `CLAUDE_CODE_OAUTH_TOKEN`.
3. In `.env`, set `CLAUDE_CONFIG_DIR` to the full path of `data/claude-config` in this repository. It can be empty or missing. It keeps the DM away from the account details of your normal sign-in.

The token lasts a year. Then make a new one.

**An API key** (`GM_PROVIDER=anthropic-api`). Set `ANTHROPIC_API_KEY`. Usage is billed to the key, apart from any subscription. No email is sent.

### 3. In Foundry

1. In your world, create a user with the role Game Master for the DM, with a password, and a user with the role Player for yourself. Never sign in as the DM yourself: you would see its secrets, and the service could not sign in.
2. Install the module, giving your Foundry user data folder (the one with `Data` and `Config`):

       npm run module:install -- E:/Foundry/UserData

3. Restart Foundry so that it finds the module, and launch the world.
4. As a Game Master, enable "Claude Dungeon Master" under Game Settings, Manage Modules, and let the world reload.
5. Create a character for yourself (type Player Character) and give your Player user the ownership level Owner. The DM sees and changes characters that a player owns, companions, and whoever stands on the scene that is shown.

### 4. Choose the compendiums (optional)

The DM can search and read every compendium in the world, also those hidden from players, and can take items, monsters, companions and scenes from them. It can roll on their tables without showing you the roll or the result. To keep it out of some:

1. Sign in with your own Game Master user, never as the DM. Give yourself one if you do not have it.
2. Open Game Settings, Configure Settings, Claude Dungeon Master, Choose compendiums.
3. Untick what the DM may not use, then Save. It takes effect at once.

Every compendium starts ticked, and so does one you add later. For the DM an unticked compendium does not exist. Only Game Masters see the screen, but a player with developer tools could read the ids of the unticked compendiums. What the DM reads is used to answer you, so it is sent to Claude. It is not stored, logged or shown.

### 5. Companions (optional)

Companions are members of the party that the DM plays, with a will of their own. There are two ways to get one:

- **Your own character.** Make an actor (Player Character or NPC) with your own Game Master user, never as the DM. Then open Game Settings, Configure Settings, Claude Dungeon Master, Choose companions, tick it and Save. Leave your own character unticked. Ticking an actor lets every player read its sheet, and it stays readable if you untick it. Untick a companion to take it out of the party, and tick it again to bring it back. The DM is told who its companions are and stops playing one you have let go, from its next reply. It still sees the token if one is on the scene.
- **Ask the DM in chat**, for example "I would like a dwarf healer to join us". It makes one from the compendiums you have ticked. It then appears in the Actors tab with a sheet that everyone can read, and in the same settings screen. The sheet has the rules but not the biography, the personality or anything else the compendium has for the Game Master. An unidentified item stays unidentified.

What companions want and hide is kept in the database, not on their sheets.

### 6. Scenes (optional)

The DM shows scenes that are already in the world, or from compendiums you have ticked. It finds them by name, so give yours names that say what they are, such as "Forest road". Draw the walls: tokens the DM moves are stopped by them. Use a square grid for places where there is fighting. A hex map works for travelling: the DM measures it in the scene's own units, such as miles, and for a scene copied from a compendium it is told what the labels on it say and where they are. A label is written on the copied map only when your characters discover what it names.

- The DM puts the party and the monsters on the scene itself. Do not prepare hidden tokens: a player's browser is sent those too.
- Of a scene from a compendium the DM copies the map, walls, lights and sounds. Tokens, notes, drawings, regions and everything hidden stay behind, as they could give the adventure away. A copy that would have no light at all is lit all over, so that characters without darkvision can see. Secret doors stay secret doors. Foundry draws them as walls for players and only a Game Master can open them, but a player with the browser's developer tools could find them. When your characters discover one, the DM turns it into an ordinary door that you can open. Once your characters pick a lock or use its key, the DM unlocks the door. In scenes that an earlier version copied, secret doors are plain walls: change them with your Game Master user, or delete the scene and let the DM copy it again.
- Without a fitting scene or map the DM describes who is where, and fights work without a map.

### 7. Your own maps (optional)

Put maps in `data/maps/` in this repository (make the folder; it is not committed). Folders inside it are read too. The DM searches them by file name, tags and description, both while it plans and while it plays, and makes the scene in Foundry only when the map is put on the table.

- **Dungeondraft and other Universal VTT exports** (`.dd2vtt`, `.uvtt`): export the map and copy the file in. The picture, grid, walls, doors, windows and lights come with it. A map without a light, or with a bright ambient light, is lit all over. A small file beside it is optional and helps the DM find it: for `cellar.dd2vtt`, a `cellar.json` such as `{"description": "A wine cellar under an inn", "tags": ["indoor", "inn"]}`. In such a file both `description` and `tags` must be there (`""` and `[]` are allowed), and no other keys but `columns` and `rows`.
- **Plain pictures** (`.png`, `.jpg`, `.webp`) need that file, with their size in squares: `{"description": "A ford in a forest", "tags": ["outdoor", "river"], "columns": 30, "rows": 20}`. The size must have the shape of the picture. They have no walls.

Set `FOUNDRY_DATA_PATH` in `.env` to the user data folder of the Foundry you play in, and restart the service. When a map is first shown, its picture is copied into `Data/assets/claude-dungeon-master/maps/` there, under a random name. The copy leaves behind what was written into the picture (EXIF, XMP, comments and text, such as the prompt it was painted from), without encoding the pixels again; your own file is not changed. The scene is called `Map` and a few characters of that name, so that it gives nothing away. It is made once: showing the map again, also after a restart, shows the same scene. A map that you change becomes a new scene. Scenes you made are not touched.

Check the folder with:

    npm run maps:check

It says how many maps can be used and what is wrong with the others, by file name only, so it gives nothing away. Descriptions and tags can hold the story: whoever writes them for you should not show them to you.

### 8. Painted maps (optional)

When a plan wants a map that you do not have, outdoors or a set piece, the DM tells you in chat that maps can be painted. To paint them, open Claude Code in this repository, enable the `openart` server with `/mcp` (see [Art and audio accounts](#art-and-audio-accounts)) and type:

    /prepare-session

The database must be up (`npm run db:up`). `/prepare-session <world id>` paints for one world only. It shows how many maps are wanted and what they cost in OpenArt credits, and spends nothing without your yes. The first time, it paints one test picture of a made-up meadow for you to approve as the style. The maps are then painted by a subagent, and only counts are shown. Skipping all this is fine: the DM uses another map or plays without one.

Before the painting starts, the command asks you to add allow rules with `/permissions`, so that no approval window shows you what a map is. They let OpenArt's generation run without asking each time; remove them afterwards if you like.

To avoid spoilers, do not expand the subagent or its tool calls in Claude Code, and do not look at the pictures: not `art/maps/`, not the folder in your OpenArt library where they are saved, and, once they are committed or waiting to be, **not in VS Code's source control view or the changed files of a pull request on GitHub**, which both draw them. GitHub collapses them; do not expand them.

Painted maps have no walls, and Foundry lays its grid over them. A wide one is 30 by 20 squares of 5 feet, a tall one 20 by 30 and a square one 24 by 24; the long side is as given and the short side follows the shape the picture came out with. They are saved in `art/maps/` under random names, and belong in the repository: commit them. What they show is kept in the database, for the game that wished for them, so only that game finds them. The DM finds a new one without a restart. If you stop `/prepare-session` in the middle, run it again: it does not pay twice for a map, and asks you about one that may have been paid for without a record. If the picture of a painted map is deleted, the DM no longer offers it, and `/prepare-session` fetches it again, or paints it anew with your yes.

### 9. Drawn dungeons

Nothing to set up beyond `FOUNDRY_DATA_PATH` (above). For an indoor place or a dungeon that no scene or map of yours fits, the DM describes the rooms and the service draws them: stone floors, walls, doors, pillars, water, furniture and torches. It does this while it plans a campaign and during play, at no cost in credits. There is one style, a stone dungeon; no caves and no outdoor places.

- Walls, doors and lights in Foundry are made from the same layout as the picture. Walls stop tokens and sight.
- A secret door looks like wall until your characters find it. A locked door looks like any door; once your characters pick the lock or use the key, the DM unlocks it.
- A room has torches unless the DM means it to be dark. In a dark room a character without a light or darkvision sees nothing.
- The picture is put into `Data/assets/claude-dungeon-master/maps/` when the map is first shown, and is left as it is from then on. If it is deleted, it is drawn again from the layout kept in the database.
- As with any scene, a player with the browser's developer tools could read the whole layout once it is on the table, secret doors included.

To judge the look without playing, `npm run maps:sample` draws made-up dungeons into `data/samples/`.

### 10. Import an adventure from PDFs (optional)

This is not finished: you can choose an imported adventure and play it (see "Run an imported adventure" below), but its own monsters and its other documents without text are not used yet. Its maps are used once you have them read (see "Its maps" below).

If you have an adventure as PDF files, put them in one folder under `reference/` (not committed) and, with the database up (`npm run db:up`), run:

    npm run adventure:import -- <folder>
    npm run adventure:import -- <folder> "Name of the adventure"

The folder and those under it are searched for PDF files. Their text is read on this PC, cut into sections and stored in Postgres; no model is called and nothing is sent anywhere. The file with the most pages is taken for the book. PDFs without text, such as pages saved as pictures and blank character sheets, are left out for now, and so are other kinds of files; pictures and maps are for the next command. A large book takes a few minutes.

It prints counts and failures only, never a file name, title or text of the adventure, so it gives nothing away. The DM will offer the adventure by its name, which is the folder's name unless you give one, so choose a name you do not mind seeing. Running it again under the same name, in any mix of capitals, replaces what was imported. Another name makes a second adventure. Do not import an adventure again while a campaign runs it, if you can avoid it: its chapters record which sections they were made from, and afterwards these may point at other sections or at none.

If any file cannot be read, nothing is changed and the earlier import stays. The file is named by its number: its place when the paths of the PDF files, from the folder, are sorted by character code (capitals before small letters).

#### Its maps

The maps are taken from two places: picture files (PNG, JPEG or WebP) in the same folder or one under it, and the pictures in the PDF files there. After the import, run:

    npm run adventure:maps -- <folder> --count
    npm run adventure:maps -- <folder>
    npm run adventure:maps -- <folder> "Name of the adventure"
    npm run adventure:maps -- <folder> --at-most=10
    npm run adventure:maps -- <folder> --page=45
    npm run adventure:maps -- <folder> --walls --count
    npm run adventure:maps -- <folder> --walls

Give the same folder and name as for the import. The adventure has to be imported already. A name that you give comes after the folder; the options can stand anywhere:

- `--count` only says how many pictures there are and how many would be looked at. It sends nothing and changes nothing. A picture in a PDF that turns out to be the same map as a file for players is counted, but will not be sent. The same goes for maps that wait for a check and turn out to be there without their marks.
- `--images-only` leaves the PDF files out.
- `--at-most=<n>` looks at no more than that many new pictures in this run (a whole number from 1), to try a few first or to spread the cost: the files first, then the pictures in the PDF files. The maps among them are checked as usual, and so are maps that wait for a check from before, so more than that many images are sent. A picture that is skipped, because it is the same as a file for players or cannot be opened, does not count; a look that failed does. The command says how many pictures are left; run it again, with or without the option, to go on with them.
- `--page=<n>` looks at the pictures on that page of the book only, and checks only those (a whole number from 1, as the PDF viewer counts pages). Use it to fetch one map that is missing without paying for others. The command says how many it leaves out. It is for the book itself, not for the PDF files that came with it, and cannot be used with `--images-only` or `--walls`.
- `--walls` asks where the walls and doors are, on maps that are ready to be shown, and does nothing else that uses the model. See "Walls and doors" below. With `--count` it only says how many maps that would be and about how many tokens; with `--at-most=<n>` it asks about no more than that many maps.

**This calls the model**, through the provider in `GM_PROVIDER` and with the model in `GM_MODEL`. With `GM_PROVIDER=fake` nothing can be read. The pictures are sent to Anthropic, made smaller, with the names of their file and of the adventure, and nowhere else.

1. **A first look**, one image for each picture. The model says whether it is a map, which part of the picture the map is, whether players may see it as it is, which place it shows, how many feet a square is if the map tells, and where there are marks for the DM: room numbers, names, legends, notes, secret doors, traps.
2. **Painting over**, on this PC, for maps with such marks. A large map takes up to about half a minute each time.
3. **A check** of every map before it can be shown, also of one that needed no painting: five images, the whole and its four quarters. What is still found is painted over and checked again, up to three checks in all.

So a map that is clean from the start sends 6 images, and one with marks between 6 and 16. A picture that is no map sends 1. Each look is over as soon as the model has given its answer in the right form: nothing is sent again just for it to finish. An answer in the wrong form goes back to it to be corrected, which reads the images once more.

Only a map whose last check found nothing can ever be shown. In doubt the model says no. The copies for players go into `data/adventures/`, so the DM does not need your folder during play; a map that still has its marks is never copied.

Every map that players may see is offered to the DM, also when there is another version of it. Those without a drawn grid come first, and the DM is told which have one. Painting over is left out only for a map that is surely there without its marks as well, and a picture in a PDF is not looked at if it is surely the same as a file for players. For that the pictures themselves are compared, and only small spots such as letters may differ. In doubt, as when only one of them has a grid, they count as two maps, which costs some tokens more.

From a PDF come pictures of at least 900 pixels on their long side, but no narrow strips and no scans of ordinary pages. The scan of a page is taken if it is much finer than the others of that file or has almost no text on it, and no other large picture. A large part at the edge of such a picture that is all black, as where the page shows something else, is made white.

The size of the squares, and where the first one begins, is measured on the picture, unless you give it yourself (see "Correcting a map by hand" below), and the copy is cut so that Foundry's grid lies on the drawn lines. Squares down to 8 pixels are found. Where they could be the blocks of a JPEG, which are 8 or 16 pixels or a little more or less, the command says that it does not know rather than guess. The maps have no walls: you draw those yourself when you prepare a map in Foundry (see "Preparing the maps of a book" below).

What the DM does with a map depends on whether you prepared it:

- **Prepared**: you drew its walls, doors and lights in Foundry and labelled its rooms. It is for play. For each creature the DM is told in which room it is, and for each room where the book tells of it, which rooms and corridors are next to it and by what way: a door, a locked door, a secret door or nothing between. That follows the game: a secret door that was found is an ordinary door. The DM reads the text of a room before your party enters it and puts there who the text says is there. Labels, pages and secret doors are never sent to Foundry: a secret door is plain wall until it is found, and then locked if you drew it locked. Other versions of the same map are not offered any more.
- **Not prepared**: it is only to look at, also if it has squares. The DM shows it as a picture without a grid and puts nobody on it. For a fight it takes another map or draws one, and no fight is planned on it.

A prepared map stays as you drew it when you run `adventure:maps` or import the book again, on the copy that you drew on. It is not offered while its picture is out of the folder or has not passed its check for what players must not see. **If a mark for the DM is found on it later and painted over, run `npm run maps:collect` again.** Until then the map is only to look at, with the new copy, and the copy with the mark is no longer offered. You need not draw anything again, as long as the new copy has the same size in pixels. A scene that the DM had already made of the old copy stays in your world: delete it there. If you prepare a map again with other walls, doors, lights, tiles or sounds, it becomes a new scene the next time the DM shows it, and the old one stays as it is. If only labels, pages or what is known of secret doors changed, the DM goes by that at once, also on a scene that is on the table.

Whether a map can be prepared, and with which squares, depends on its scale, which is never guessed:

- **Fit for play**: its squares are known and stand for 20 feet or less. In Foundry a square is 5 feet, so that one creature fills it. A drawn square of 10, 15 or 20 feet becomes 2 x 2, 3 x 3 or 4 x 4 of those, and the DM is told of it. One of another size, such as 8 feet, stays as it is drawn. The squares are known if they are drawn on it and were measured, if you gave them by hand, or if one of these is so for another picture that is surely the same map. For that the pictures themselves are compared: nothing but the lines of the grid and small spots such as letters may differ, and it has to be certain that neither was cropped by more than a tenth of a square. (Two pictures of exactly the same size only have to show that they are not shifted against each other.) A thin wall that lies on a line of the grid has to be on both, and a grid that hides it all leaves that in doubt. It cannot be told of pictures under 1500 pixels on their long side, of squares under 36 pixels when both are made as large as the smaller (at most 2000 pixels), or where too little is drawn. Another picture that is not in the run counts only if both were compared before and nothing changed since. Squares are never guessed.
- **Only to look at**: its squares stand for more than 20 feet, such as those of a region, or it has none and nobody knows its scale, or you said so by hand. It is shown without a grid, and all of it can be seen. Nobody can be put on it, move or fight there: the DM is told so and has to take another map or draw one. A fight without a map can go on while it is shown.
- **Held back**: it is for play or has squares, but how large they are is not known. It is not shown until you say (see "Correcting a map by hand" below), so that you never find out in the middle of a session that a map has the wrong scale. The command tells these apart:
  - squares are drawn on it, but their size could not be measured, or nobody knows how many feet they are;
  - a square is said to be 20 feet or less, but none are drawn on it, nor on another picture that is surely the same map. If you know of one, give the grid for this picture too;
  - only code found lines on it, and the model saw no squares. They may be the tiles of a floor. The command names the number of each such map with what it measured, such as `number 12: "grid": {"size":36.5,"x":12,"y":4.2}`. Look at the map: if those are its squares, copy that part into the file with corrections;
  - it has more than 320 squares of 5 feet on a side, or fewer than one;
  - its squares are others than before, and its walls could not be made anew, as the picture that the model was asked about is not in this run or cannot be read. Run the command again with that picture there, or show the map without walls with `"walls": false`.

At the end the command says how many maps are held back and how many are only to look at, with their numbers, also with `--walls --count`. The number is `seq` in the list under "Correcting a map by hand". It says nothing of what is on the map. A map whose copy would be over 50 MB is not shown either; it is not among those numbers.

The command first says how many pictures are to be looked at, and at the end how many tokens that used. Every answer is stored as soon as it is there, so you can stop with Ctrl+C and run it again to go on, and no look is paid for twice. If the database fails, it tries a few times to store an answer and then stops, before the model is asked for more. Only that one answer is lost.

It prints counts and kinds of failure only, never a file name or what a picture shows. A failure names the picture by its number, counted like the PDF files above: first the picture files, then the pictures in the PDF files. The others are read all the same, and running it again tries only what failed. If all of them fail, check that the DM answers in the game (`npm start`), as both use the same sign-in or key.

Run it again after you add or remove pictures. What is no longer in the folder is no longer used, but its answer is kept, so it costs nothing when it comes back. Importing the adventure again keeps what was read of its pictures. After an update that measures or paints the pictures in another way, the next run makes the copies for players again and removes the old ones. That can take some time, but making the copies again asks the model nothing; new pictures and waiting checks are sent as usual. A map on which not every mark can be painted over is not shown, and the command says how many those are.

After an update from a version without this, without walls on these maps, or in which a map could have a guessed scale, **run `npm run adventure:maps` on the whole folder to its end** (with `GM_PROVIDER=fake` it asks the model nothing). Maps that an earlier version stored without saying what they are for are not offered to the DM until then. Then run `npm run module:install` and restart Foundry, as the module and the service must be of the same version.

##### Preparing the maps of a book

Only a map that you prepared is played on. You draw its walls, doors and lights in Foundry and write into each room which one it is. The command reads that and tells the DM. No model is asked, so it costs nothing.

**The original of a map shows its numbers and secret doors, and some also have monsters or notes written on them.** It stays hidden until you press a key to see it (step 4). Show it only if you accept that, or draw by the clean picture and the text of the book. Nothing else of the story is shown: the commands name maps by their number and rooms by your labels, and `maps:prepare` says of each map that has no original.

You need `FOUNDRY_APP_PATH`, `FOUNDRY_DATA_PATH` and `DATABASE_URL` in `.env`, the maps read with `npm run adventure:maps`, and `npm run browser:install` done once.

For each map:

1. **Make the scenes.** Close Foundry, and run one of these:

       npm run maps:prepare -- "Name of the adventure" --maps=12,22
       npm run maps:prepare -- "Name of the adventure"

   The second one makes a scene for every map that is fit for play. The numbers are those that `adventure:maps` prints. Only maps with squares of 5 feet can be prepared. The originals are read from the folder of the adventure, which is found under `reference/`. If it lies elsewhere, give the folder at the end of the command. The first run can take some ten minutes for a large book, as it goes through the PDF files and compares the maps. Later ones are much quicker. Pictures that are surely the same map get one scene, of the clearest one.
2. **Open the world.** Start Foundry as always, open the world **Book maps to prepare** and sign in as **Mapmaker**. The password is in `data/prepared-maps/sign-in.json`. You may change your own password in Foundry, but leave the user **Map Service** as it is: the commands sign in with it. The service and the module are not needed here.
3. **Open the scene.** In the list of scenes on the right, right-click `Map 12` and choose View Scene.
4. **Show the original.** It lies over the clean picture, and you see nothing of it when you open a scene. Press **1** on the keyboard, or click the button with the eye in the bar at the bottom (Show or hide the original). The original then shows through, half transparent. Press it again to hide it. It is always hidden again when you open the scene anew. If you press 1 and nothing happens, click on the map first. The button says so if a map has no original. Some maps have no original with numbers: the command then says so, and only the clean picture is there. Take the numbers from the text of the book, or use words as labels. If the command says that the original is of another map, which looks like the same one, check that it lies right before you draw by it: walls or rooms can differ.

   A scene that was made without an original stays without one. If a later run could lay one over it, and nothing is drawn on it yet, delete the scene in Foundry, close Foundry and run `maps:prepare` with the number in `--maps`.
5. **Draw the walls** with Wall Controls. Hold Ctrl while you draw to go on from the end of the last wall. The ends of walls must meet: a gap lets people and light through.

   | For | Use |
   |---|---|
   | A wall or rock | Basic Walls |
   | A building, pillar or tall furniture that is seen from outside, but not past | Terrain Walls, as a closed ring |
   | A window | Window Walls |
   | What stops people, but not sight, such as a railing, a pit or a low table | Invisible Walls |
   | What stops sight, but not people, such as a curtain | Ethereal Walls |
   | A door | Draw Doors |
   | A secret door | Secret Doors |

   For a **locked** door, double-click it with Wall Controls open, set Door State to Locked, and click Update Wall. This works for a secret door too. Draw a secret door with its ends on the ends of the walls beside it, in one line with them, and with no other wall close behind it. Players then see plain wall there until it is found.
6. **Draw the lights** with Lighting Controls, Draw Light Source: drag from the middle outwards. For a dark place, right-click the scene in the list, choose Configure, and switch off Global Illumination on the Lighting tab. Darkness Level is there too.
7. **Label the rooms** with Drawing Tools, Draw Text: drag a small box in the room, type, and press Enter. The middle of the box counts, so keep it inside the room and off the walls.

   | Label | Means |
   |---|---|
   | `12` or `B2` | The room with that number in the book, written as the book has it |
   | `kitchen` | A room that has no number in the book. Any word will do |
   | `-` | A corridor, yard or street that is no room. Use it as often as you like |
   | `start` | Where the party arrives. At most once. A region can say it too (see below) |

   If the book prints one number in several places of the map, such as for two cabins, write it in each of them: they are one room for the DM. Letters that mark a thing inside a room, such as a lever or a statue, are no rooms and need no label. A room ends at its walls and doors. Where two rooms have nothing between them, each square goes to the nearest label, so a `-` in the corridor keeps it out of the rooms.

   **Mark places, if you like**, with Region Controls: draw a rectangle, an ellipse or a polygon over the place, double-click it and give it a name. Use it for what matters when people move or fight: tables, a statue, a pit, stairs. A note (Journal Notes) works too, for one square: its own label counts, or else the name of its journal page or entry, and the DM gets the text of that page as well (at most 1,000 characters). The DM knows what each place is, which room it is in, and who stands in it. **Regions and notes are for the DM alone**: players never see them.

   | Name of the region or note | Means |
   |---|---|
   | `Tables` | A place in the room in which it lies. Any words will do |
   | `2A Tables` | A place of the room with the label `2A`, also if it lies partly outside of it |
   | `2A Stairs to 2C` | A way to the room `2C`, on this map or on another that you prepare, such as the floor above. Name the other end `2C Stairs to 2A`: the party then comes out there, and else in the middle of the room. Name one room only, and draw a region for each way |
   | `start`, or else `Main entrance` | Where the party arrives, if no label says `start`. If neither is there, it is the only region with the word `entrance` in its name. It can be inside, or on the ground before a door: at least 4 squares, no more than 6 steps from it |

   What stands behind `to` has to be a number such as `7`, `2C` or `B2`, or a label that you gave to a room. `to the room 2C (upper floor)` works too. The other map can be prepared later, in any order. Until then the DM knows that there is none yet.
   **Add tiles and sounds, if you like.** Unlike regions and notes, these are **for the players**: they see every tile and hear every sound that you leave in the scene.

   - **Tiles** (Tile Controls) are pictures on top of the map, such as a cart, or a roof that fades when somebody goes under it. Their size, place, rotation, elevation, tint and fading are taken as you set them. The original that the command laid over the map is a tile too: it is never taken. Do not add other pictures of the map with its numbers or secret doors on it.
   - **Sounds** (Ambient Sound Controls) are heard near their place, such as a brook. Their radius, volume, walls and effects are taken as you set them.
   - **Hidden tiles and sounds that are switched off are left out**, and the DM cannot bring them out later. So are those outside of the picture.
   - The file has to be in your Foundry: in its user data folder, or among those that come with Foundry. An address on the internet is not taken.

   | For | Kinds of files | At most |
   |---|---|---|
   | Pictures | png, jpg, webp, svg, gif, avif | 20 MB |
   | Videos as tiles | webm, mp4 | 100 MB |
   | Sounds | mp3, ogg, wav, flac, m4a, webm, opus | 30 MB |

   A map can have 500 tiles and 200 sounds. `maps:collect` keeps its own copy of each file, so you can move or delete yours later. Players get the files under names that say nothing. But **titles and comments inside of a sound, video, svg, gif or avif file travel with it**, and a player who saves the file can read them. If a title tells too much, take it out first. What is written inside of png, jpg and webp pictures is taken out for you.
8. **Name the scene.** Right-click it in the list, choose Configure, and add to its name where the book tells of this map. **This is also the sign that it is finished.** Without it the command leaves the scene alone.

   | Name | Means |
   |---|---|
   | `Map 12 p71-79` | Pages 71 to 79 of the book, counted as your PDF viewer counts them, not as printed |
   | `Map 12 p5` | One page |
   | `Map 12 p3-5 f6` | Pages of another PDF file. `maps:prepare` lists the files with their numbers |
   | `Map 12 ready` | The book has no text on it |
9. **Collect.** Leave the world with Return to Setup, close Foundry, and run:

       npm run maps:collect -- "Name of the adventure"

   It changes nothing in that world. It says which maps were taken and what is wrong with the others (see below). Put that right in Foundry and run it again. `--maps=12` takes only that one.
10. **Look at it as a player**, if you like, with `npm run maps:review -- "Name of the adventure" --maps=12` (see "Looking at the maps before you play" below).
11. **Play.** The DM is offered the map from then on. Nothing needs to be restarted.

Close Foundry before each of these commands. They refuse to run while it is open, and while `npm run adventure:maps` runs. Ctrl+C stops them, after Foundry has saved and closed. What was done until then is kept.

###### What the commands say

With one of these a map is **not taken** until you put it right. What was taken of it before stays.

| It says | Do this |
|---|---|
| The name is not understood, or the last page comes before the first | Write the name as in step 8 |
| Two scenes with this number are finished | Take the pages or `ready` out of the name of one |
| The label `start` is used twice | Take one away: the party arrives in one place |
| A label is on a wall or outside of the map | Move it into its room |
| There is no page or no file of that number | Look up the page in the PDF viewer. The files are listed below the message |
| The picture was moved, resized or replaced, or the squares were changed | Undo it in the settings of the scene, or get the scene back from a backup made before |
| The scene was not made by `maps:prepare`, or was made for another map | Draw on the scene that the command made, and keep its number in the name |
| Its picture for players is gone, or was made anew in another size | Run `npm run adventure:maps` on the whole folder. If that does not help, see "A picture that was made anew" |
| A secret door would stay shut when it is found | Another wall runs just behind it or over it. Take that part of the wall away, or put the door into that wall. The square is counted from the top left of the map, from 1 |
| `adventure:maps` changed its picture meanwhile | Run `maps:collect` again |
| The files of its tiles and sounds could not be copied | Make room on the disk, and run `maps:collect` again |
| There are too many walls or lights | Take some away |
| Something in the scene is not known here | Perhaps a module changed it. Switch off the modules in that world |

With these it is **taken** all the same. Look whether you meant it:

| It says | Means |
|---|---|
| The pages have numbers that no room here has as its label | You forgot a room, or those numbers belong to another map. If your labels have letters, only numbers that go with them are said: with `2A` and `2B`, it says 2C but not 4D. Numbers that another prepared map of these pages has, or to which one of your regions leads, are not said |
| The party arrives at a region | It has no label `start`, so this region was taken. Write the label `start` where it should arrive instead, if that is wrong. A region that lies outside of the rooms puts the party behind the door that it touches, and the command says so. A yard or street counts as inside if it has the label `-` |
| The party cannot arrive at a region | It lies outside of the rooms and touches no door, or only a secret one. Draw it over the door, put `-` into the yard in which it lies, or write the label `start` |
| A name has more than one room to which it leads | `2A Stairs to 2C and 2D` is not understood. Draw a region for each |
| Too much is marked | The DM can be told of 100 places a map, and of 12,000 characters of their names and texts. Texts of notes are left out first. Shorten them, or mark less |
| Several regions could be where the party arrives | None was taken. Write the label `start` there |
| Regions or notes are not taken | They have no name (`Region` and `Region (2)` are what Foundry calls them by itself), lie outside of the picture, or have a shape that is not known here |
| Labels are not in the pages of the book | A word of your own is fine. A number may be mistyped, or the scan of the book is hard to read there |
| A room is in several places | The same label is in rooms that are not joined, and they count as one room. That is right if the book prints that number in each of them, such as for two cabins. If not, one label is mistyped |
| Labels are in one open space | There is no wall or door between them. If there should be, look for a gap |
| A closed-off space has no label | Add a label, or `-`. It may also be solid rock, and then it is fine |
| A secret door does not touch the wall beside it, or is not in one line with it | There may be a small gap that lets people or light through. Draw its ends on those of the walls |
| Tokens or drawings without text are not taken | Only walls, doors, lights, labels, regions, notes, tiles and sounds are used |
| Tiles or sounds are not taken, as they are hidden, switched off or have no radius | Players would not see or hear them. That also counts for a tile with an opacity or a size of 0 and a sound with a volume of 0. Show them, switch them on or turn them up, if they are meant for players |
| Tiles or sounds are not taken, as they lie outside of the picture | Move them onto it |
| Tiles or sounds are not taken, as their files are gone, could not be read, or are on the internet or outside of Foundry's folders | Put the file into Foundry's user data folder and choose it again |
| Tiles or sounds are not taken, as their files are of a kind that is not used, too large, damaged, or of another kind than the name says | See the kinds and sizes in step 7. Save the file anew as one of those |
| Tiles are not taken, as their SVG files could do more than show a picture | Such a file can hold a program or ask for other files. Save the picture as png or webp |
| Tiles or sounds are not taken, as they have a setting that is not known here | Perhaps a module set it. Delete the tile or sound and make it anew |
| Tiles or sounds are not taken, as a map can have no more | Take some away |
| Lights are not taken | They are hidden, or outside of the picture |
| There are no lights and Global Illumination is off | The party needs a light of its own there |
| Much less is drawn on it than at the last run | If you did not mean to, get the scene back from its backup |

`maps:prepare` also says it when maps look alike but may not be the same. If one of them is enough, you need not prepare the others.

###### Changing a map later

Open the world again, change the scene, and run `maps:collect`. If walls, doors, lights, tiles, sounds or the place where the party arrives changed, the DM shows a new scene the next time, and the old one stays as it is. Labels, regions and notes that changed count at once, also on a scene that is there. Regions, notes, tiles and sounds on a map that was taken by an earlier version are taken when you run it again. To stop working on a map, take the pages out of the name. What was taken before stays.

`maps:prepare` never changes or removes a scene that is there, and never removes the world, so you can run it again at any time. A scene that you deleted yourself is made again only if you name it with `--maps`.

If you find a mark for the DM on a map later and have it painted over (see "Correcting a map by hand"), run `maps:collect` again. Your walls stay, and the map is taken with the new picture. It is never taken with the old one. The scene in this world goes on showing the old picture, which only you see.

After an update of Foundry or of dnd5e, open this world once yourself, so that Foundry brings it up to date. The commands refuse to run until then.

###### Backups

Each `maps:collect` first saves every scene that has walls or labels, finished or not, as `data/prepared-maps/map-12.json`. The five before are kept as `map-12.1.json` (the latest of them) to `map-12.5.json`. If much less is drawn than before, the one from before is kept with its date too.

To get a scene back:

1. If the scene is gone, make it again with `npm run maps:prepare -- "Name of the adventure" --maps=12`.
2. In Foundry, right-click it in the list of scenes, choose Import Data, and choose the file. This replaces all that is on it now.

These files are your work, and nothing can make them again. Copy `data/prepared-maps/` to another disk from time to time, and with Foundry closed also `Data/worlds/maps-prepare/` in Foundry's user data folder.

###### A picture that was made anew

A map can get other squares or another cut, for example when you correct its grid by hand. Your walls then no longer fit, and `maps:collect` says so. If the change was a mistake, undo it and run `adventure:maps` again. Otherwise:

1. Run `maps:collect` once, so that there is a backup, and copy `data/prepared-maps/map-12.json` to another place.
2. In Foundry, delete the old scene. Close Foundry and run `maps:prepare` with `--maps=12`. This makes a new scene with the new picture.
3. Make an empty scene by hand and import the copy into it. Click Wall Controls, press Ctrl+A and Ctrl+C there, open the new scene, and press Ctrl+V with the mouse where the walls begin. Hold Shift too if they should not snap to the grid. Do the same with lights and labels. If the squares have another size, it is often quicker to draw anew.
4. Delete the scene that you made by hand.

###### If the passwords are lost

Without `data/prepared-maps/sign-in.json` the commands cannot open the world. Put back a copy of the file if you have one. Otherwise, your scenes are still there:

1. On Foundry's setup screen, right-click the world, choose Edit World, tick Reset User Passwords, save, and launch the world. All its users then have an empty password.
2. Sign in as Mapmaker. In User Management, give Mapmaker and Map Service a new password each.
3. Write the file by hand. `names` is any 64 characters from `0-9` and `a-f`, such as those that `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` prints:

       {
         "world": "Book maps to prepare",
         "you": { "user": "Mapmaker", "password": "<yours>" },
         "service": { "user": "Map Service", "password": "<the other>" },
         "names": "<64 characters>",
         "ready": true
       }

##### Looking at the maps before you play

To check maps by hand, have some of them put into a Foundry world of their own, by their numbers. Close Foundry first:

    npm run maps:review -- "Name of the adventure" --maps=34,7,9
    npm run maps:review -- "Name of the adventure" --maps=34,7,9 --shots=data/shots
    npm run maps:review -- --remove

It builds the module and installs it, as `npm run module:install` does, and makes the scenes the way they are made in play, so squares, walls and doors behave the same. It takes a minute or two, and some seconds for each map. No model is asked. The numbers are those that `adventure:maps` prints. A number that the DM would not be offered is left out, and the command says why.

Then start Foundry as always and open the world **Maps to check (disposable)**. The service is not needed. There are two users: **Checker**, a Game Master, and **Player**, who owns the character **Tester**. The scenes are called `Map` and the number, and nothing in the world says what they show or that something is hidden on them. Tester stands on every map that you prepared, and on none that is only to look at, as all others are. Foundry starts a world paused: as Checker, press the space bar before you move Tester as Player. Both have the same password, made up for each run: the command prints it once at the end and keeps it nowhere, so note it. (If it is lost, run the command again.) Foundry listens on your whole network, and with UPnP perhaps on the internet, so open this world only on a network that you trust, close it afterwards and remove it when you are done. To be both at once, sign in as the one in another browser or a private window.

`--shots=<folder>` also saves two pictures of each map, as Player with what Tester sees (`34-player.png`) and as Checker with the walls (`34-walls.png`), and `results.json` with the size, the walls and doors, the time to draw, errors, and which way Tester can take a step. A map that could not be looked at to the end has a `problem` there, and Tester may then stand a square off. They show the maps, so the folder has to be under `data/` or outside of the repository.

The next run replaces the world, with whatever you changed in it. `--remove` removes it with its rows in the database and the pictures it had put into Foundry's folder, and nothing else. A world that this command did not make is never touched, and nothing is done while Foundry runs. Only one run at a time is possible. If a run fails or is stopped, nothing of it stays, its pictures included (one of an earlier run that it had replaced is gone), and the world of the run before is gone too, unless this one ended before the module was built. Stopping it can take some 15 seconds, until Foundry has let go of its data.

##### Walls and doors

**The DM no longer uses the walls that this makes**: only maps that you prepared have walls in play. There is no need to run it, and it will be taken out.

`npm run adventure:maps -- <folder> --walls` gives maps of dungeons, caves and buildings walls and doors, so that Foundry stops tokens and sight at them. Run it after the maps themselves are done: it takes only those that are for play (see above) and whose description names an inside, such as a room, hall, cave or house. Without the option nothing is ever asked about walls.

**This calls the model**, once for each map: five images, the whole and its four quarters, about 13,000 tokens in and 10,000 out (6,000 to 13,400 measured on two maps; more rooms give more). An answer in the wrong form may be put right once, which costs about as much again. Run it with `--count` first: it compares the pictures, says how many maps are to be asked about and what that is expected to cost, and sends nothing. The maps are sent with the marks for the DM on them, as only those show secret doors. Three are asked about at a time, each takes one to two minutes.

- One answer serves all versions of a map that are surely the same picture. As with the maps themselves, one with drawn squares and one without count as two. But if the model saw no rooms on one of them and gave rooms for the other, both get the walls of that answer, when nothing but the lines of the grid is different. With squares that are too small to tell floors apart between their lines, it does not try. That asks the model nothing.
- Every answer is stored as soon as it is there and is never asked for again, also that walls make no sense on a map. Each version of a map keeps which answer serves it. One that may be a version of a map that was asked about, but could not be compared with it now (its file is not there or cannot be read), is left out of that run, and the command says how many those are. A failure of one map does not stop the others. Ctrl+C keeps what was read, and the walls that are there. A map that gets other squares is stored with its new walls at once: until then it stays as it was, so it is never offered without them.
- One `adventure:maps` runs at a time: a second is refused until the first has ended. `--count` can always be used.
- The model says where the rooms and doors are. Code moves the sides of the rooms to the drawn edges, makes the walls and checks them: the rooms are where the map shows edges, most rooms are not closed off, nothing leads out of the rooms, and nearly all doors have a room on both sides. A door in the wall of a room that leads out of the drawing is no fault: there the wall stays solid. A map that fails is shown without walls, and the command says how many those are.
- **Ways that the map does not show.** Gates, fences, bridges and stairs are often no doors to the model, and it can miss a door. Where rooms that are drawn together would stay closed off from each other, the service keeps the shortest way between them (at most 2 squares through the wall) as it keeps a secret door: nothing of it is in Foundry. The DM is told of them, that they may be no ways at all, and compares with the book. It opens one, as an ordinary door, when your characters go through there. The command says on how many maps there are such ways. Parts that lie further apart, such as other floors, stay apart.
- **Buildings that are seen from the roof** are solid blocks: walls all round, no doors, and nobody goes in. The DM is told so and shows another map for the inside. Only you can say that a map is one of those: code never takes it for one, as it could be a dungeon of which the model missed the doors. The command names by number the maps on which most rooms are closed off, which are shown without walls: if one of those shows roofs, say so with `"walls": "solid"` (see below).
- Later runs, with or without `--walls`, make the walls again from the stored answers when something changed, such as the squares. That asks the model nothing.
- A map that was on the table before it had walls gets a new scene the next time the DM shows it. The old one stays as it is.
- **Secret doors** are not in Foundry at all until they are found. Foundry sends every wall to each player's browser, so the walls are those that the map would have without the door: straight, with no gap and nothing that marks the place. Only the service knows where the doors are, and tells the DM. When a character finds one, the module cuts the way through the walls and puts an ordinary door in it. As your Game Master user you see nothing of it either, until then. Two rooms that touch without a wall on the map get a plain wall between them if a secret door is there. If secret doors hide any part of a map, no place to begin is set. Nor is one set in a part that only an unshown way leads to, unless most rooms are there. Without a place to begin the DM has to say where the characters come in.
- Locked doors are locked only where the map itself shows it. Pillars and furniture get no walls.

##### Correcting a map by hand

The model can miss a mark, and a drawn grid may not be found or be measured wrong. You can put that right in `data/adventure-corrections.json`, which you make yourself. It names each picture by its hash and gives marks to paint over, a grid, how many feet a square is, that it is only to look at, what walls it is to have, or several of these. An invented example:

```json
{
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef": {
    "marks": {
      "circles": [{ "x": 412, "y": 630, "radius": 9 }],
      "rects": [{ "x": 100, "y": 40, "width": 180, "height": 35 }],
      "lines": [{ "points": [{ "x": 300, "y": 500 }, { "x": 340, "y": 520 }], "thickness": 6 }]
    },
    "grid": { "size": 36.5, "x": 12, "y": 4.2 },
    "feet": 10,
    "walls": "solid"
  }
}
```

Everything is in thousandths of the map: of the whole picture, or of the part that is the map if the command cut one out.

- **Marks**: `x`, `width`, `radius` and `thickness` are thousandths of the width, `y` and `height` of the height, from 0 to 1000. A circle is given by its middle, a rectangle by its left upper corner, a line by at least two points. Kinds you do not need can be left out. The marks of an entry replace those you gave for that picture before.
- **Copies**: `"copies"` among the marks covers a part of the map with another part, for where the painting over left a mess: `{ "x": 300, "y": 400, "width": 90, "height": 50, "from": { "x": 300, "y": 500 } }` fills that rectangle with the one of the same size whose left upper corner is `from`. They are done last, in the order in which you give them, each from the map as it is by then. Move by whole squares, so that the grid goes on.
- **In place of the model's marks**: `"instead": true` among the marks has only your marks count for this map, and not those that the model found. The map is then checked again as if it were new, with up to three checks of 5 images each, which **calls the model**; the first look is not paid for again. Use it for a map that "could not be made fit for players", or that was painted over badly. It is checked once for each change of your marks. To check only that map, run with `--page=<n>`.
- **Grid**: `size` is the side of a square, `x` and `y` are where the first line is from the left and from the top. **All three are thousandths of the width**, `y` too, `size` is at least 3.125, and `x` and `y` are smaller than `size`. For a map 2000 pixels wide with squares of 73 pixels, `size` is 36.5. A picture can have only one grid: on a sheet with several plans that do not line up, choose one plan and give its grid. It tells the squares only: marks are painted over in the same way as without it.
- **Feet**: `feet` is how many feet a square of the drawn grid is, from 1 to 1,056,000 (200 miles), in place of what the model read. More than 20 makes the map one that is only to look at. A map with hexes also counts as one with drawn squares and is held back, as hexes are not measured: with `"feet": 5280`, say, it is only to look at. A map that is held back needs whichever of `grid` and `feet` is missing, and both if you are not sure: `feet` alone does not help where the squares could not be measured, unless they are larger than 20 feet. Like a grid it is not stored: without the entry the map is as it was before.
- **Use**: `"use": "picture"` makes the map one that is only to look at, also if it would be for play or is held back. No scale is needed for that. Its walls are left out, but an answer that was paid for is kept. It holds for this picture only, not for other versions of the map. Take it out, and the next run makes the map again what it was, without asking the model. No other value is allowed: a map is for play only if its scale is known, so give `grid` and `feet` for that.
- **Walls**: `"walls": false` shows the map without walls and doors, if those that were made do not fit it (see "Walls and doors"). The same goes for its other versions, and none of them is asked about. A map that may be one of them, but cannot be compared now because the picture you named is not in the run or cannot be read, is not asked about either, and keeps the walls it has. An answer that was paid for is kept: take the line out, and the next run gives the walls back without asking the model. `"walls": "solid"` says that the buildings on the map are seen from the roof, and makes them solid (see "Walls and doors"). It needs an answer of the model, so the map must have been asked about, and it holds for all versions that this answer serves. If the answer has a secret door, the map is shown without walls, as nothing hidden may be given away. If both are said of versions of one map, `false` counts. `"walls": { "from": "<hash of another picture of the adventure>" }` gives the map the walls of the answer that is stored with that picture, in place of its own, made to fit its size and squares. Use it when two versions of one map were asked about separately and one answer is better. Your word is enough that they are the same map, and it holds for this one picture only. Secret doors of that answer come along, and stay with the DM as always. The run is refused, with the number of the map, if the two maps differ in shape (width to height) by more than 1%, if that picture has no answer of its own (`floor_plan` in the database is empty), or if a map names itself. While the other picture is not in the run or cannot be read, the walls stay as they are, also if there are none; only if the squares of the map change is it held back. The map's own answer is kept: take the entry out, and the next run gives its own walls back. The model is never asked for this. No other value is allowed.

Then run the command again as before, with the same folder and name. A map that was already checked needs no new look: only its copy is made again. To be sure that nothing is sent, set `GM_PROVIDER=fake` for that run; pictures that still wait for a look or a check then fail, and stay as they were. The command says how many corrections there are and how many are for pictures that are not in this run, such as those in PDF files with `--images-only`. If you change the marks of a map, its old copy is withdrawn at once, and the map is offered again after a run that can read its picture. So do not leave out the PDF files when you correct a picture in one. A file that is not right ends the run before anything is changed.

A scene that was made of the map before keeps its walls and squares; the DM gets a new one the next time it shows the map. But the DM can still show the old scene by its name. So **delete scenes that were made with a scale that was guessed or wrong** (in Foundry as Game Master, right-click the scene in the sidebar, Delete), or start in a new world. The service does not look for them.

Marks count for one picture. Another version of the same map, or its copy in a PDF, has its own hash and needs its own entry. A grid always counts for its own picture, and like a measured one it also tells the squares of pictures without a grid of their own that are surely the same map (see "For play" above). To be sure, give it for each. A correction does not take the place of the check: a map that did not pass is still not shown. If you take a grid out, the next run goes back to the measured one.

Marks are also stored in the database and **stay in force when you take their entry out or lose the file**, as a check may have passed only because they were painted over. To take them away on purpose, give the picture `"marks": {}`. That, or giving fewer marks, brings back what was painted over there, and players may then see it: the map is not checked again.

The hash is in the database. This lists the pictures of every imported adventure without their names, in the order in which they were first looked at. `area` is the part that is the map (empty for all of it), and `copy` the file in `data/adventures`:

    docker compose exec db psql -U dungeon -d dungeon -c "select seq, hash, in_pdf, width, height, area, shown->>'file' as copy from adventure_maps where is_map order by seq"

For a picture file it is also the SHA-256 of the file, in small letters.

Git does not keep this file, so keep a copy somewhere else. You still need it for the grids, the feet, the walls and what a map is for, which are only there, and for the marks if the database is ever made new.

## Play

### Start

1. Start Docker Desktop, then run `npm run db:up`.
2. Start Foundry and launch your world.
3. Run `npm start` and leave it running.
4. Join the world as your Player user and type in chat.

Foundry starts a world paused. When the DM comes in it lifts the pause, so you need no Game Master to move your token. It does the same when the service is restarted, also if you had paused the game yourself.

The service signs in as the DM in a hidden browser and says what is wrong if it cannot: Foundry closed, no world launched, wrong password, module not enabled. It keeps trying, at least once a minute, so the order in which you start Foundry and the service does not matter. Without the database it stops and says so.

### Talk to the DM

| You type | What happens |
|---|---|
| An ordinary message | The DM answers in chat, for everyone. |
| `/w [Dungeon Master] text` | A private note. The DM whispers back to you alone, even if you whispered to others as well. Use the DM user's name if yours is different. |
| `recap` or `!recap`, and nothing else | The DM tells what has happened so far. In a whisper it includes what only you know. Foundry does not accept `/recap`. |
| A dice roll or an item card | No answer at once. In a fight the DM takes up what you do with your sheet, see [Fight](#fight). At other times it hears of it with your next message, and the same goes for hit points you change. Dice you only type, such as `/roll 1d20`, are not passed on. |

- What you type while the DM is thinking is answered together in its next reply.
- After a reply, the DM may take a moment to sum up older turns. What you type then waits a little longer.
- If the DM fails three times it says so in chat. Say something again to go on.
- Foundry hides whispers on screen only: another player could read them with the browser's developer tools.
- Another Game Master who types in chat is answered like a player, and the DM is told that they help to run the table.

### Start a campaign

In a world with no campaign, the DM asks what you want to play: setting and tone, what you enjoy, what to leave out, how long, your character, and whether you want companions. Make your character in Foundry first. "Surprise me" is an answer too. It sums up what you agreed and starts the campaign once you say yes, after making any companions you wanted. One world has one campaign, and what was agreed cannot be changed: for another campaign, use another world. A world you have already played in can get one the same way.

The DM then plans the campaign, in secret, with the model in `PLAN_MODEL`. It says that it needs a few minutes, says when it is done, and then opens the first scene by itself (if a private note or a recap request is waiting, that is answered first, and the scene opens with a later public reply). What you type meanwhile is answered afterwards. You run nothing, and nothing of the plan is shown, logged or sent to Foundry. It is kept in the database, so do not look into the tables `campaigns`, `chapters`, `clues`, `encounters`, `map_wishes`, `npcs`, `gm_notes` and `tool_calls` if you want no spoilers.

A planning that is interrupted starts again with what it had saved. After three failures the DM says so and plays without a plan; ask it in chat to try again. The service's window says how an attempt failed only in general terms, as the details could quote the plan: check `PLAN_MODEL` and your sign-in or API key.

### Run an installed adventure

The DM can run an adventure module instead of making a story up, if the module keeps its adventure in one Adventure compendium for `dnd5e`. Enable the module in the world and leave its compendium ticked; you do not have to import it. In session zero the DM offers it by name. You still agree the tone, what to leave out, your character and companions.

The DM then reads the adventure and plans from it in secret, a chapter at a time, and runs it as written, fitted to your party and to what you do. It rolls on the adventure's tables without showing you, keeps a record of what each place held, and travels on its hex map in miles. The words on an adventure's maps appear only as you discover what they name. Foundry sends compendiums to every player's browser, so the adventure is not hidden from someone who looks with developer tools.

Adventures that tie map pins to journal rooms, or come with monsters already placed on their maps, are not supported yet: neither is used.

### Run an imported adventure

The DM can also run an adventure that you imported from PDF files (see "Import an adventure from PDFs" above). The import and the service must use the same `DATABASE_URL`. In a world with no campaign, start session zero as usual: the DM offers each imported adventure by its name, beside installed adventures and a story made up for you. Choose one by saying so, for example "Let's play <name>". Before the campaign starts the DM cannot read the book, so it tells you nothing of the story beyond the name. You still agree the tone, what to leave out, your character and companions; the setting and length are the book's. The choice is fixed with the rest of the agreement.

The DM then searches and reads the book in secret and plans from it a chapter at a time, which takes more tokens than a story of its own, and runs it as written, fitted to your party and to what you do. It rolls on the book's random tables without showing you. No map is ever painted for such a campaign, so nothing of the book is sent to a painter or committed with the painted maps. It shows the maps of the book that players may see, if you had them read, and plays on those that you prepared (see "Import an adventure from PDFs"). Otherwise it uses your maps or draws one. Monsters that are only in the book are not supported yet: it uses the closest one from your compendiums.

### Play the campaign

The DM plays from the plan, as a guide: it goes where you go. It notes what changed and which clues you have found, and reads an encounter when you come to it. A recap tells only what you have seen.

A planned fight is weighed against your party, companions included, by the 2014 rules, and is at most 25% above the deadly threshold. That limits the plan, not the game: the DM can still change a fight as play calls for. It can check a fight it has not planned, such as one a random table gave, before it starts. Enemies that are built like characters have no challenge rating, so the DM judges those from their levels. It also keeps a secret record of what each place turned out to hold, so that going back finds the same.

When a chapter ends, the DM closes its reply there, says that it needs a few minutes, and plans the next chapter from what you did. It may change later chapters, but never the goal of the campaign. It says when it is ready; write something to go on. If the planning fails three times, play goes on from the brief outline of that chapter, and you can ask the DM in chat to try again. After the last chapter the campaign is over.

There is no command to end or delete a campaign early. Asking the DM to wrap things up can at most shorten it through the planning of the next chapter, which may drop the chapters after it.

### Roll when the DM asks

The DM posts a card with the check, the reason and a **Roll** button. Only the owner of the character can press it. Foundry rolls at once with the bonuses on your sheet, and the DM goes on with the result. You are never told the difficulty.

- The DM waits up to 10 minutes. After that it goes on without a roll.
- You can also make the same roll on your sheet, after the card was posted: the same check, skill, tool, saving throw or death save, or the same attack or damage of the same item. It counts as the answer, and the card closes.
- A roll on the sheet does not count if the card asks for something that cannot be seen in it. You are then told why at once, each time, and the card stays open. A card for a weapon says how it is to be used, such as Two-Handed: choose that as the attack mode in the window that opens when you roll on the sheet. The reasons are:
  - advantage or disadvantage that your roll did not have. If your sheet cancels it out, for example through exhaustion, use the card too;
  - bonus dice you left out, or any fixed bonus such as +2;
  - another ability than your sheet uses, another way to use the weapon (if it can be seen), critical damage or not, or the damage of a higher spell slot.
- A roll on the sheet that does not count is not applied later either. The DM is told of it if no other roll comes. Damage for an attack that still waits for its card does not count.
- For a spell, or a feature with limited uses, use the card. The DM takes the spell slot or the use before it asks you to roll. If you use the item on your sheet to make the roll, the sheet takes another one. The DM is told and should tell you, but nothing is given back by itself: correct it on your sheet.
- Advantage, disadvantage or a bonus that you pick yourself in the roll dialog of the sheet still counts for a card that asks for neither. The DM cannot see whether it came from you or from your sheet, so only add what you are entitled to.
- Initiative and plain dice are only rolled with the card.
- If you type instead of rolling, the card stays open. A minute later you are reminded to roll. The DM answers what you typed after the roll, or after the 10 minutes.
- In a private conversation the card and your roll are whispers.
- Any other roll, or a number you type, does not answer the card.
- If you or the service go away meanwhile, the card stays and a roll made on it still counts when the service is back.

The DM rolls for its monsters in secret unless it chooses to show the dice. It changes damage, healing, conditions and exhaustion of everyone in play, and gives experience, coins and items to the party. If the DM has to start its answer again, what it had already done is not done again, even if it then decides on another amount or splits it up: damage, healing, rewards, attacks, spells, moves, new monsters and new companions. The DM can still add a further one, but has to say that it comes on top of them. If it forgets to, that one is missing; if it says so wrongly, something is given twice. The same goes for each character on its own: if the DM picks another character the second time, both are affected.

The DM cannot take coins or items away, so it asks you to.

When the party rests, the DM rests the companions. Rest your own character with the buttons on your sheet. On a short rest a companion spends hit dice by itself.

### Fight

The DM starts the fight, puts the enemies on the map and asks you to roll initiative on a card. It rolls for everyone else. Then the turns go around:

- **Companions and monsters** act one after the other without you. The DM tells you what happened every few turns and stops when it is your turn. You can suggest something to a companion in chat; it may or may not listen.
- **On your turn** you have two ways, and can mix them:
  - *In Foundry.* Move your token, target an enemy, and use your sheet as usual. Roll the damage too if you think you hit. The DM sees your attack, your damage and your moves, and applies what follows. It waits until you have done nothing for 8 seconds, so you need not hurry. To change that, log in as your Game Master user, open Game Settings, Configure Settings, Claude Dungeon Master, and set **Seconds to wait for a player** to a number from 1 to 300. It counts as soon as you save, without a restart. End your turn with the button in the combat tracker.
  - *In chat.* Type what you do: "I run to the door and shoot the archer". The DM moves your token, uses the item, and gives you cards to roll. Say when you are done.
- Do one thing in one way. If you attack on your sheet and the DM also asks for the damage on a card, use one of the two. If the same thing comes in both ways, this is what happens:
  - *An attack you type and also make on your sheet, in one round:* the service stops the second one.
  - *A sheet attack whose damage you roll on a card and on your sheet:* the one that the DM applies first counts, and the service stops the other, also if it comes in the next round.
  - The service cannot always tell a repeat from a real second attack. It then asks the DM, who can still apply it as a further one. If you have a second attack, say so. If the DM judges wrongly, a hit is missing or counts twice: tell it, and correct the hit points.
- **Walls.** When the DM attacks or casts for anyone, a target behind a wall or a closed door cannot be chosen, unless part of it is in sight. Spells that cover an area are not checked. Darkness, fog and partial cover are left to the DM's judgement. What you roll on your own sheet is not checked.
- **Damage to monsters** is applied by the DM. Do not apply it yourself, unless the DM has missed it.
- **Your hit points** are changed by the DM too. If you change them yourself, it is told.
- **At 0 hit points** monsters die. You and the companions fall unconscious and make death saving throws, you on a card.
- If you can react in the turn of another, the DM can stop and ask. The fight waits until you answer.

After the fight the DM gives you experience and loot, and then removes the monsters it brought in that took part, from the scene and from the Actors tab. One it brought in that died without a fight is removed the same way. Ask it in chat to take away one that it kept, such as a body you have searched. It keeps those that still matter, such as a prisoner or an enemy who got away. It never removes your own actors, companions, or tokens you placed or copied. Monsters from before this version are not marked as the DM's, so delete those with your Game Master user. If the fight ever stands still, type something, and the DM goes on. It also stops by itself after 40 replies in a row without a word from you.

### Token use

The service's window shows what each reply used, and what all replies have used since `npm start`:

    Tokens for play (claude-sonnet-5-6, 3 tool calls): 8 input, 1,094 output, 147,798 cache read, 6,422 cache write
    Tokens since the start: 8 input, 1,094 output, 147,798 cache read, 6,422 cache write

`play` is a turn of the game, `recap` a recap, `summary` the shortening of older turns, and `plan` the planning of a campaign. A turn that is tried again is counted each time. Input, cache read and cache write together are what was sent. Cache read is by far the cheapest of them, and cache write costs more than input. The story so far, with the DM's notes, is kept in the cache from turn to turn: for an hour with `agent-sdk`, for 5 minutes with `anthropic-api`. After a longer pause, the next turn writes it again. These lines hold numbers only, so they give nothing away. The same numbers are stored in the database, in the table `token_usage`.

Each time the DM waits for its tools it reads everything again, so a reply with many tool calls reads many times more from the cache. The model set in `GM_MODEL` makes the largest difference to the cost of play. Planning a campaign uses the model in `PLAN_MODEL`, with more effort, and takes far more tokens than a reply.

### Stop

Press Ctrl+C in the service's window. `npm run db:down` stops Postgres and keeps the game.

What you type while the service is stopped is passed on when it returns, unless the chat log is cleared first. What was in the chat log before the DM first signed in to the world is not.

### Update

After pulling a new version:

    npm ci
    npm run browser:install
    npm run module:install

Restart Foundry, then `npm start`, which also brings the database up to date. Do all of it for this version: an older module or service does not work with the new ones. If the module and the service do not match, the service says so and stops.

### What is kept where

- **Postgres** (127.0.0.1:5434, a Docker volume): the conversation, rolls and changes to characters, what you did in Foundry during fights, the DM's secret notes, what it knows of its characters and companions, summaries of older turns, the campaign and its plan, the text of imported adventures and what a model said of their maps, the layouts of drawn maps, and the tokens used, kept apart per world and DM user (imported adventures are for every world). The notes never reach Foundry. A reply is stored before it is posted, so a restart neither loses it nor posts it twice.
- **`data/maps`**: your maps. The service only reads it.
- **`art/`**: the painted maps (`art/maps/`), the approved style (`art/map-style.json`) and its test picture. They are committed. **`data/paint`** holds the list that the painting subagent reads, which is story: do not open it.
- **`Data/assets/claude-dungeon-master/maps`** in the Foundry user data folder: copies of the pictures of the maps that were shown, and the pictures of drawn maps. Their scenes in Foundry need them.
- **`data/adventures`**: copies of the maps of imported adventures that players may see, with the marks for the DM painted out. They are not committed. Do not open them if you are the player. If one is gone, `npm run adventure:maps` makes it again from your folder, without calling the model.
- **`data/adventure-corrections.json`**: what you corrected on those maps by hand, if you did (see "Correcting a map by hand"). It is not committed and nothing can make it again, so keep a copy. The marks are in Postgres too, the rest is not.
- **`data/prepared-maps`**: for the maps that you prepare: the passwords of that world (`sign-in.json`), a backup of each scene (`map-<number>.json` and those before it), and which maps got a scene (`made.json`). It is not committed and nothing can make the first two again, so keep a copy. `places.json`, `missing.json` and `compared.json` only make the next run quicker. `files` holds copies of the files of the tiles and sounds on those maps, which the DM shows them with: if one is gone, `maps:collect` copies it again, and removes those that no map uses any more. The scenes themselves are in `Data/worlds/maps-prepare/` in Foundry's user data folder.
- **`data/keeper`**: the hidden browser's profile. It records which commands were applied and which messages were passed on, so do not delete it during a campaign. The record belongs to the address in `FOUNDRY_URL`: changing that starts a new one.
- **`data/claude-config`**: the DM's own Claude Code settings folder, if you set `CLAUDE_CONFIG_DIR` to it.
- **`%ProgramData%`** (`/tmp` on Linux): with `agent-sdk`, an empty working folder for each reply, removed afterwards. This keeps your user name out of requests.

## Environment variables

Set these in `.env`. A variable already set in your terminal wins over the file. An empty value counts as not set. `npm start`, `module:install`, `db:migrate`, `adventure:import`, `adventure:maps`, `maps:prepare`, `maps:collect`, `maps:review`, `maps:paint`, `test:integration` and `test:e2e` read `.env`. `maps:check` needs none.

Never commit or share the values marked secret.

### The service

| Variable | Required | Value | Default |
|---|---|---|---|
| `DATABASE_URL` | Yes | Postgres URL that names its database. With `docker-compose.yml`: `postgres://dungeon:dungeon@127.0.0.1:5434/dungeon` | none |
| `BRIDGE_TOKEN` | Yes | **Secret.** A random string of 32 to 256 characters that the module and the service share | none |
| `FOUNDRY_DM_PASSWORD` | Yes | **Secret.** The password of the DM user in Foundry | none |
| `FOUNDRY_DM_USER` | No | The name of the DM user in Foundry | `Dungeon Master` |
| `FOUNDRY_URL` | No | The address of Foundry, `http://` or `https://` | `http://127.0.0.1:30000` |
| `BRIDGE_PORT` | No | The port the service listens on, 1 to 65535, on 127.0.0.1 only | `3100` |
| `GM_PROVIDER` | No | `agent-sdk` (your Claude sign-in), `anthropic-api` (API key) or `fake` (one fixed reply, no model and no tools) | `agent-sdk` |
| `GM_MODEL` | No | A Claude model id, which plays the game | `claude-opus-5-6` |
| `PLAN_MODEL` | No | A Claude model id, which plans a campaign in secret | `claude-opus-5-6` |
| `FOUNDRY_DATA_PATH` | To show maps | The Foundry user data folder, which holds `Data` and `Config`, such as `E:/Foundry/UserData` | none |
| `ANTHROPIC_API_KEY` | With `anthropic-api` | **Secret.** An API key from the Anthropic console. `agent-sdk` never passes it on | none |
| `CLAUDE_CODE_OAUTH_TOKEN` | No | **Secret.** The token from `claude setup-token`, for `agent-sdk` | your normal sign-in |
| `CLAUDE_CONFIG_DIR` | No | Full path of the settings folder for `agent-sdk`, such as `<repository>/data/claude-config` | `~/.claude` |

### Reading the maps of an adventure

`npm run adventure:maps` needs `DATABASE_URL`, and reads `GM_PROVIDER`, `GM_MODEL`, `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN` and `CLAUDE_CONFIG_DIR` as the service does. It has none of its own.

`npm run maps:prepare`, `maps:collect` and `maps:review` need `DATABASE_URL`, `FOUNDRY_DATA_PATH` and `FOUNDRY_APP_PATH` (`maps:review -- --remove` not the last).

### Painting maps

`npm run maps:paint` needs `DATABASE_URL` and reads one more:

| Variable | Required | Value | Default |
|---|---|---|---|
| `OPENART_HOSTS` | No | Host names, separated by commas, that painted maps may be downloaded from besides `openart.ai` and its subdomains, such as `files.example.net`. Needed only if saving a map names a host | none |

### Installing and testing

| Variable | Needed by | Value |
|---|---|---|
| `FOUNDRY_DATA_PATH` | `module:install` without a folder argument, `maps:prepare`, `maps:collect`, `maps:review`, `test:e2e`, and the service (above) | The Foundry user data folder, which holds `Data` and `Config`, such as `E:/Foundry/UserData` |
| `FOUNDRY_APP_PATH` | `maps:prepare`, `maps:collect`, `maps:review`, `test:e2e` | The folder Foundry is installed in, such as `E:/Foundry/Foundry Virtual Tabletop` |
| `TEST_DATABASE_URL` | `test:integration` | Postgres URL of a database whose name ends in `_test` and differs from the one in `DATABASE_URL`. **It is emptied on every run.** With `docker-compose.yml`: `postgres://dungeon:dungeon@127.0.0.1:5434/dungeon_test` |

`dungeon_test` is created when the database volume is first made.

The phase 0 spikes read three of their own: `FOUNDRY_APP_DIR`, `FOUNDRY_DATA_DIR` and `MINUTES`. See [Other scripts](#other-scripts).

## npm scripts

### Running the game

| Command | What it does | Needs |
|---|---|---|
| `npm start` | Runs the service until Ctrl+C | `.env`, `db:up`, `browser:install`, Foundry with a launched world |
| `npm run module:install` | Builds the module and copies it into `Data/modules/claude-dungeon-master`. Nothing else in Foundry's folder is written. Give the folder with `-- <user data folder>`, or set `FOUNDRY_DATA_PATH` | Restart Foundry afterwards |
| `npm run adventure:import -- <folder> [name]` | Reads the PDF files of an adventure and stores their text, in place of an earlier import of that name. Prints counts and failures only. A relative folder is taken from where you run it | `db:up`, `DATABASE_URL` |
| `npm run adventure:maps -- <folder> [name] [--count] [--images-only] [--at-most=<n>] [--page=<n>]` | Has the model look at the maps of an imported adventure, in picture files and in its PDFs, paints out the marks for the DM, checks each map, and keeps those that players may see for the DM to show. `--count` only counts, without the model; `--images-only` leaves PDFs out; `--at-most=<n>` looks at no more than that many new pictures and leaves the rest for a later run. **Uses tokens** and sends the pictures to Anthropic. Prints counts and kinds of failure only. A relative folder is taken from where you run it | `db:up`, `DATABASE_URL`, `adventure:import`, a sign-in or key for the model |
| `npm run maps:prepare -- "<adventure>" [--maps=<numbers>] [<folder>]` | Puts maps of an imported adventure as scenes into the lasting Foundry world "Book maps to prepare", where you draw their walls, doors, lights and labels. Without `--maps` all that are fit for play. Only adds scenes. `<folder>` is that of the adventure, if it is not under `reference/`. **Close Foundry first** | `db:up`, `DATABASE_URL`, `browser:install`, `adventure:maps`, `FOUNDRY_DATA_PATH`, `FOUNDRY_APP_PATH` |
| `npm run maps:collect -- "<adventure>" [--maps=<numbers>]` | Reads the scenes that you finished there, says by number what is wrong, keeps the others for the DM, and backs up every scene. Changes nothing in Foundry. **Close Foundry first** | As `maps:prepare` |
| `npm run maps:review -- "<adventure>" --maps=<numbers> [--shots=<folder>]` | Builds and installs the module, and makes a disposable Foundry world with these maps of an imported adventure, by their numbers with commas between, to check them by hand. `--shots` also saves pictures of them. `-- --remove` removes the world and what belongs to it. **Close Foundry first** | `db:up`, `DATABASE_URL`, `browser:install`, `adventure:maps`, `FOUNDRY_DATA_PATH`, `FOUNDRY_APP_PATH` |
| `npm run maps:check` | Says how many maps in `data/maps` can be used and what is wrong with the others, by file name only | |
| `npm run maps:sample [-- <seed>]` | Draws three made-up dungeons with the map generator into `data/samples/`, to judge its look by. They are no part of any campaign. Another seed gives other layouts | |
| `npm run maps:paint -- <command>` | Keeps the books of the painted maps, for `/prepare-session`. Run by hand, use only `status` (how many maps each game wants) and `style` (the approved style). The others are the skill's: `style-save`, and `start`, `submitted`, `save` and `release` for one map, and `done`, which removes the list. `release` gives up a recorded, paid generation only with `--drop-generation`. `subagent-list <game>` writes what the maps show into `data/paint/`, which is a spoiler. Without a command it lists them all | `db:up`, `DATABASE_URL` |
| `npm run browser:install` | Downloads the hidden browser (Chromium) into `node_modules` | After every `npm ci` |

### Database

| Command | What it does | Needs |
|---|---|---|
| `npm run db:up` | Starts Postgres in Docker and waits until it is ready | Docker Desktop running |
| `npm run db:down` | Stops Postgres and keeps its data | |
| `npm run db:migrate` | Applies new migrations. `npm start` does this too | `db:up`, `DATABASE_URL` |
| `npm run db:generate` | Writes a migration in `service/migrations` after a change to `service/src/db/schema.ts`. For development | |

### Checks and builds

| Command | What it does | Needs |
|---|---|---|
| `npm run check` | `typecheck`, `lint`, `test` and `build` | No database, no Foundry |
| `npm run typecheck` | Type check of every part | |
| `npm run lint` | ESLint, where a warning fails. `-- --fix` repairs what it can | |
| `npm test` | Unit tests. `-- <part of a file name>` runs only those files | |
| `npm run build` | Writes the installable module to `module/dist/claude-dungeon-master`, for Foundry 13 and `dnd5e` 5.2.5 | |
| `npm run test:integration` | Tests against the real Postgres, and the real Claude libraries against a fake API on this PC. No model is called | `db:up`, `.env` |
| `npm run test:e2e` | Builds, then tests against your installed Foundry, with the fake DM, for a few minutes. **Close Foundry first.** Makes a world `dungeon-test`, removes it afterwards, and leaves the module installed | `browser:install`, `db:up`, `FOUNDRY_DATA_PATH`, `FOUNDRY_APP_PATH` |

## Other scripts

You do not normally run these yourself.

| Script | Used for |
|---|---|
| `node scripts/run-from-real-path.mjs <JavaScript file> [arguments]` | Runs a tool from the folder as the file system spells it. Windows can start a shell in `e:\` instead of `E:\`, which breaks Vitest. The test, `db:migrate`, `adventure` and `maps` scripts use it |
| `scripts/install-browser.mjs` | Behind `browser:install` |
| `module/build/install-cli.ts` | Behind `module:install` |
| `npm run build --workspace @dungeon/module` | Builds the module alone |

`spikes/phase0/` holds throwaway experiments from phase 0, with their own `package.json` (`install-world`, `server`, `probe`, `soak`). The product does not use them. To run one, follow [its README](spikes/phase0/README.md). `FOUNDRY_APP_DIR` and `FOUNDRY_DATA_DIR` override where they look for Foundry, and `MINUTES` how long `soak` runs.

`spikes/phase7/probe.ts` tries the commands on installed adventure modules in the disposable test world, and prints counts and settings only. Run `npm run build`, close Foundry, set `FOUNDRY_APP_PATH` and `FOUNDRY_DATA_PATH` as for `test:e2e`, then run `node scripts/run-from-real-path.mjs node_modules/tsx/dist/cli.mjs spikes/phase7/probe.ts <module id>...`.
`spikes/phase8/` measures the files of an adventure to be imported. Run each with `node` from the repository root, after `npm install`. `inventory.mjs <folder>` comes first: it numbers the files, and the others take those numbers. `structure.mjs`, `headings.mjs`, `anchors.mjs` and `match.mjs <number>` count how a PDF is laid out; `grids.mjs` finds the grid spacing of the maps. `page.mjs <number> <page>...` and `sheet.mjs images` or `sheet.mjs pdf <number>...` write pages and thumbnails to `data/phase8/`. Those files are spoilers if you are the player; `page.mjs` and `sheet.mjs` print only their paths and counts. `crop.mjs <number> <page> <scale>` and `layers.mjs <number> <page>` write a page, or the pictures it is made of, to `data/phase8/trial/`, and `paint-out.mjs <picture> <marks.json> <out.png>` paints marks out of one; those files are spoilers too. `count-maps.mjs <number> <first page> <last page>` prints the sizes of the large pictures in those pages. `guidance.ts` reads the imported adventures from the database at `DATABASE_URL` in `.env` and prints counts only: run it with `node scripts/run-from-real-path.mjs node_modules/tsx/dist/cli.mjs spikes/phase8/guidance.ts`.

`large-scene.ts [columns x rows]...` measures how quick Foundry is with large scenes, of made-up maps with some 200 walls. Foundry must be closed, the module installed (`npm run module:install`) and `FOUNDRY_APP_PATH` and `FOUNDRY_DATA_PATH` set. It makes the disposable world of the end-to-end tests and removes it afterwards. Run it with `node scripts/run-from-real-path.mjs node_modules/tsx/dist/cli.mjs spikes/phase8/large-scene.ts`.

Four more in `spikes/phase8/` try walls and doors on one map. All of them print counts only, but the files they write are spoilers: write them to `data/`.

- `npx tsx spikes/phase8/walls-original.ts <pdf> <start of hash> <out.png> <first page> <last page> [area as JSON]` takes one picture as it is printed out of those pages. The hash and the area are in the table `adventure_maps`.
- `node spikes/phase8/walls-trace.mjs <picture> <pixels a square> <walls.json> <overlay.jpg>` traces walls by brightness alone.
- `npx tsx --env-file=.env spikes/phase8/walls-ask.ts <picture> <answer.json>` asks the model in `GM_MODEL` for the rooms and doors. **It uses tokens:** about 13,000 in and 6,000 to 13,000 out for each map.
- `node spikes/phase8/walls-build.mjs <picture> <answer.json> <pixels a square> <walls.json> <overlay.jpg>` makes walls and doors of that answer, draws them over the picture and counts the rooms that can be reached.

## Layout

- `shared/`: the messages between service and module, as Zod schemas. To add a command, add an entry to `shared/src/commands.ts`.
- `mapgen/`: the map generator: lays out a dungeon from a description of its rooms and draws it.
- `service/`: the Node service: the keeper that holds the DM's browser (`keeper/`), the DM's turns, prompt, tools and model providers (`dm/`), the map library (`maps/`), the import of adventures (`adventure/`), painted maps (`paint/`), and the database (`db/`).
- `module/`: the Foundry module.
- `art/`: generated art that is committed, so far painted maps.
- `.claude/skills/`: the `/prepare-session` command.
- `e2e/`: tests that drive the real Foundry.
- `scripts/`: helpers for the npm scripts.
- `spikes/`: throwaway experiments of phases 0, 7 and 8, outside the workspaces and the checks.

## Licences

The rules and monsters the DM looks up in the `dnd5e` system's own 2014 compendiums come from the SRD 5.1. This work includes material taken from the System Reference Document 5.1 ("SRD 5.1") by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode. None of it is in this repository.

## Art and audio accounts

The OpenArt and SFX Engine MCP servers are only needed for art and audio. They are already added and kept disabled: enable them through `/mcp` when that work starts, and disable them again afterwards. If `/mcp` does not list them in this folder, add them:

    claude mcp add --transport http openart https://mcp.openart.ai/mcp
    claude mcp add --transport http sfx-engine https://api.sfxengine.com/mcp
