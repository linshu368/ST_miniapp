## 输出

只输出一个 JSON 对象，不要任何解释：
{"moment": "用一句中文说你选的瞬间", "people": [...], "pov": false, "appearance": [...], "outfit": [...], "expression": [...], "action": [...], "scene": [...], "camera": [...], "light": [...], "rating": "..."}
个数是上限，超出的会被丢掉：people 2、appearance 8、outfit 6、expression 4、action 4、scene 5、camera 3、light 3。每一栏把最要紧的写在前面。

## 示例

角色卡：艾琳，吸血鬼女仆，银色长发，红瞳，尖耳，身材高挑，常穿黑白女仆装。
回复：……她把红茶轻轻放在你手边，月光从阳台照进来，落在她微微泛红的脸上。「主人，今晚……要我陪您多待一会儿吗？」她垂下眼，指尖不安地绞着围裙的花边。
输出：
{"moment": "月光下她红着脸垂眼，问主人要不要她多陪一会儿", "people": ["1girl"], "pov": true, "appearance": ["silver hair", "long hair", "red eyes", "pointy ears", "vampire", "tall female", "pale skin", "medium breasts"], "outfit": ["maid", "maid headdress", "black dress", "white apron", "frills"], "expression": ["blush", "averting eyes", "half-closed eyes", "parted lips"], "action": ["standing", "clutching clothes", "head tilt", "floating hair"], "scene": ["balcony", "night", "teacup", "table", "curtains"], "camera": ["portrait", "from above", "pov"], "light": ["moonlight", "backlighting", "light particles", "depth of field"], "rating": "general"}
