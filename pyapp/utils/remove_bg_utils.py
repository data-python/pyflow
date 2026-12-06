import os

from removebg import RemoveBg


def remove_bg(input_path, API_KEY):
    '''

    remove.bg 官方包会直接抛异常，前端只能看到 pywebview 的 error，这里统一兜住
    输出文件默认落在原图同目录：xxx_no_bg.png
    '''
    if not API_KEY:
        raise ValueError('请先填写 remove.bg 的 API Key')

    rmbg = RemoveBg(API_KEY, os.path.join(os.path.dirname(input_path) or '.', 'removebg_error.log'))
    rmbg.remove_background_from_img_file(input_path)

    stem, _ = os.path.splitext(input_path)
    return stem + '_no_bg.png'
